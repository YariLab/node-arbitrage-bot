import { Worker } from 'worker_threads';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

class PriceService {
    constructor(chains) {
        this.chains = chains || [];
        this.priceUrl = 'https://api.binance.com/api/v3/ticker/price';
        this.exchangeInfoUrl = 'https://api.binance.com/api/v3/exchangeInfo';
        this.arrPrices = [];
        this.setSymbols = [];
        this.status = [];
        this.assets = [];
        this.lots = [];
        this.notionals = [];
        this.pairsInfo = {};
        this.loaded = false;
        this.priceTable = null;
    }

    async load() {
        this.setSymbols = await this.getSymbols();
        this.pairsInfo = await this.getAllPairs();
        this.loaded = true;
        return true;
    }

    async getPriceTable() {
        await this.load();
        const basePrice = await this.getPriceData();
        const workerData = { basePrice, pairsInfo: this.pairsInfo, chains: this.chains };
        const workerPath = join(__dirname, 'priceWorker.js');
        return new Promise((resolve, reject) => {
            const worker = new Worker(workerPath, { workerData });
            worker.on('message', (priceTable) => {
                this.priceTable = priceTable;
                resolve(priceTable);
            });
            worker.on('error', reject);
        });
    }

    async getPrices() {
        if (!this.loaded) return [];
        const basePrice = await this.getPriceData();
        return this.chains.map((chain) => {
            const { pairs } = this.getChainDirections(chain);
            return chain.join('-') + ';' + pairs.map((key) => `${key}:${basePrice[key]}`).join(',');
        });
    }

    async getJson(url) {
        try {
            const res = await fetch(url, { method: 'GET' });
            return await res.json();
        } catch (error) {
            const errorText = error.code === 'ENOTFOUND'
                ? 'No internet connection!'
                : error.code ?? String(error);
            console.error(`Error fetching JSON from "${url}":`, errorText);
            return null;
        }
    }

    async getAllPrices() {
        const prices = await this.getJson(this.priceUrl);
        this.arrPrices = prices ?? null;
        return this.arrPrices;
    }

    async getSymbols() {
        const firstAllPrices = await this.getAllPrices();
        if (!firstAllPrices) return [];
        const symbolPrices = firstAllPrices.reduce((result, item) => {
            result[item.symbol] = item.price;
            return result;
        }, {});
        return this.checkSymbols(symbolPrices);
    }

    async checkSymbols(symbolPrices) {
        const setSymbols = new Set();
        const baseCoins = ['USDT', 'BTC', 'BNB'];
        for (const ch of this.chains) {
            const syms = [];
            for (let c = 0; c < ch.length - 1; c++) {
                syms.push(ch[c] + ch[c + 1], ch[c + 1] + ch[c]);
                for (const coin of baseCoins) {
                    syms.push(ch[c] + coin, coin + ch[c]);
                }
            }
            syms.push('BNBBTC');
            for (const sym of syms) {
                if (symbolPrices[sym] && symbolPrices[sym] > 0) setSymbols.add(sym);
            }
        }
        return setSymbols;
    }

    async getPriceData() {
        const allSymbolsPrices = await this.getAllPrices();
        const newPrices = allSymbolsPrices.filter(
            (symbol) => this.setSymbols.has(symbol.symbol) && this.status[symbol.symbol] !== undefined
        );
        return newPrices.reduce((result, item) => {
            result[item.symbol] = item.price;
            return result;
        }, {});
    }

    async getAllPairs() {
        const res = await this.getJson(this.exchangeInfoUrl);
        return res ? this.getClearExchangeInfo(res) : null;
    }

    async getClearExchangeInfo(json) {
        const arrExchangeInfo = json.symbols.filter(
            (symbol) => this.setSymbols.has(symbol.symbol) && symbol.status === 'TRADING'
        );
        this.status = arrExchangeInfo.reduce((r, item) => {
            r[item.symbol] = item.status;
            return r;
        }, {});
        this.assets = arrExchangeInfo.reduce((r, item) => {
            r[item.symbol] = { baseAsset: item.baseAsset, quoteAsset: item.quoteAsset };
            return r;
        }, {});
        this.lots = arrExchangeInfo.reduce((r, item) => {
            const lotSizeFilter = item.filters.find((f) => f.filterType === 'LOT_SIZE');
            if (lotSizeFilter) {
                const digits = Number(lotSizeFilter.minQty).toString().split('.')[1];
                r[item.symbol] = {
                    minQty: lotSizeFilter.minQty,
                    maxQty: lotSizeFilter.maxQty,
                    stepSize: lotSizeFilter.stepSize,
                    digits: digits ? digits.length : 0,
                };
            }
            return r;
        }, {});
        this.notionals = arrExchangeInfo.reduce((r, item) => {
            const notionalFilter = item.filters.find((f) => f.filterType === 'NOTIONAL');
            if (notionalFilter) {
                r[item.symbol] = {
                    minNotional: notionalFilter.minNotional,
                    maxNotional: notionalFilter.maxNotional,
                };
            }
            return r;
        }, {});
        return { status: this.status, assets: this.assets, lots: this.lots, notionals: this.notionals, full: arrExchangeInfo };
    }

    getChainDirections(chain) {
        const bs = [];
        const ps = [];
        for (let i = 0; i < chain.length - 1; i++) {
            const buyCoin = chain[i + 1];
            const sellCoin = chain[i];
            const symb = this.getSymbol(buyCoin, sellCoin);
            if (symb) {
                ps.push(symb);
                if (this.pairsInfo.assets[symb].baseAsset === buyCoin) bs.push('BUY');
                else if (this.pairsInfo.assets[symb].quoteAsset === buyCoin) bs.push('SELL');
            }
        }
        return { dirs: bs, pairs: ps };
    }

    getSymbol(lCoin, rCoin) {
        if (this.pairsInfo.status[lCoin + rCoin] !== undefined) return lCoin + rCoin;
        if (this.pairsInfo.status[rCoin + lCoin] !== undefined) return rCoin + lCoin;
        return null;
    }
}

export default PriceService;
