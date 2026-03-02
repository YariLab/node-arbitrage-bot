import { Spot } from '@binance/connector';
import fs from 'fs';

const configPath = './config.json';
const configData = fs.readFileSync(configPath, 'utf8');
const config = JSON.parse(configData);

const CACHE_TTL_MS = 5000;

function getValueInUSDT(asset, balance, prices) {
    if (asset === 'USDT') return balance;
    if (prices[`${asset}USDT`]) return balance * parseFloat(prices[`${asset}USDT`]);
    if (prices[`${asset}BTC`] && prices['BTCUSDT']) {
        return balance * parseFloat(prices[`${asset}BTC`]) * parseFloat(prices['BTCUSDT']);
    }
    if (prices[`${asset}ETH`] && prices['ETHUSDT']) {
        return balance * parseFloat(prices[`${asset}ETH`]) * parseFloat(prices['ETHUSDT']);
    }
    if (prices[`${asset}BNB`] && prices['BNBUSDT']) {
        return balance * parseFloat(prices[`${asset}BNB`]) * parseFloat(prices['BNBUSDT']);
    }
    return 0;
}

class CheckBalance {
    constructor() {
        this.apiKey = config.BINANCE_API_KEY;
        this.apiSecret = config.BINANCE_API_SECRET;
        if (!this.apiKey || !this.apiSecret) {
            throw new Error("API keys not found in config.json.");
        }
        this.client = new Spot(this.apiKey, this.apiSecret);
        this._cachedBalances = null;
        this._lastFetchTs = 0;
    }

    async loadBalancesIfNeeded(force = false) {
        const now = Date.now();
        if (!force && this._cachedBalances != null && now - this._lastFetchTs < CACHE_TTL_MS) {
            return this._cachedBalances;
        }
        try {
            const res = await this.client.account();
            this._cachedBalances = res.data.balances.reduce((r, i) => {
                r[i.asset] = parseFloat(i.free);
                return r;
            }, {});
        } catch (err) {
            console.error('Error loading balance:', err);
            return this._cachedBalances ?? {};
        }
        this._lastFetchTs = now;
        return this._cachedBalances;
    }

    async getBalance() {
        return this.loadBalancesIfNeeded();
    }

    async getBalanceOfSymbol(symbol) {
        const balances = await this.loadBalancesIfNeeded();
        return (balances[symbol] ?? 0).toFixed(8);
    }

    async getBalancesOfSymbols(symbols) {
        const balances = await this.loadBalancesIfNeeded();
        const uniqueSymbols = Array.from(new Set(symbols.flat()));
        return uniqueSymbols.reduce((result, symbol) => {
            result[symbol] = (balances[symbol] ?? 0).toFixed(8);
            return result;
        }, {});
    }

    async getNonZeroBalances() {
        const balances = await this.loadBalancesIfNeeded();
        return Object.fromEntries(
            Object.entries(balances).filter(([, balance]) => balance > 0)
        );
    }

    async getBalancesWithValuesInUSDT(balances, prices) {
        const balancesInUSDT = {};
        for (const asset of Object.keys(balances)) {
            const balance = parseFloat(balances[asset]);
            const valueInUSDT = getValueInUSDT(asset, balance, prices);
            balancesInUSDT[asset] = {
                balance: balance.toFixed(8),
                valueInUSDT: valueInUSDT.toFixed(8),
            };
        }
        return balancesInUSDT;
    }
}

export default CheckBalance;
