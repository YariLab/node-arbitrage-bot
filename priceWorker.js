import { parentPort, workerData } from 'worker_threads';

const FEE = 0.99925;
const baseCoin = 'USDT';
const baseAmount = 10.0;
const minProfit = 1.06;
const minNetProfit = 0.6;
const priceRange = 10;
const ASSET_SAFETY_FACTOR = 0.9;
const DECREASE_FACTOR = 0.995;
const DECIMAL_SCALE = 10;
const MAX_PRICE_DIGITS = 8;

let setSymbols = new Set();
let arrDirections = [];
let arrPairs = [];

const VARIATIONS_ARRAY = (() => {
    const v = [];
    for (let i = 0; i <= priceRange; i++) {
        v.push(i, -i);
    }
    return v;
})();

function isEScientific(value) {
    const num = Number(value);
    return !isNaN(num) && num.toString().toLowerCase().includes('e');
}

const SYMBOL_DIGITS = {
    BNBBTC: 6, BNBETH: 4, BNBUSDT: 1, BTCUSDT: 2,
    DENTETH: 8, DENTUSDT: 6, ETHBTC: 5, ETHUSDT: 2,
    HOTETH: 8, HOTUSDT: 6, TRXBNB: 7, TRXBTC: 8, TRXUSDT: 5,
    WINBNB: 8, WINTRX: 6, WINUSDT: 7,
};

function generatePriceArrays(symbolPrices) {
    const priceTable = {};
    for (const symbol of Object.keys(symbolPrices)) {
        if (!setSymbols.has(symbol)) continue;
        const raw = symbolPrices[symbol];
        const price = isEScientific(raw) ? raw : Number(raw).toString();
        const digits = Math.min(SYMBOL_DIGITS[symbol] ?? (price.split('.')[1]?.length + 1 || 0), MAX_PRICE_DIGITS);
        const coeff = 10 ** digits;
        priceTable[symbol] = VARIATIONS_ARRAY.map((v) => Number((price * coeff + v) / coeff).toFixed(digits));
    }
    return priceTable;
}

function generateMegaTable(allCombinations, chains){
    let data = [];

    chains.forEach((chain, index) => {
        if (allCombinations[index].length > 0) {
            allCombinations[index].forEach(combination => {
                let pr = checkProfit(arrPairs[index], arrDirections[index], combination);
                if (pr >= minProfit) {
                    let combinationPrices = { ...combination};
                    let realProfit = getRealProfit(arrPairs[index], chain, arrDirections[index], combinationPrices, [], symbolPrices);

                    if (realProfit.netProfit >= minNetProfit){
                        let balanceProfit = {};
                        balanceProfit[chain[0]] = realProfit.logs[arrPairs[index][0]].balanceProfit.toFixed(8);
                        balanceProfit[chain[1]] = realProfit.logs[arrPairs[index][1]].balanceProfit.toFixed(8);
                        balanceProfit[chain[2]] = realProfit.logs[arrPairs[index][2]].balanceProfit.toFixed(8);
                        data.push({
                            id: chain.join('-') + ';' + arrPairs[index].map(key => `${key}:${Number(combination[key]).toFixed(8)}`).join(','),
                            chain: chain,
                            pairs: arrPairs[index],
                            dirs: arrDirections[index],
                            orderQty: realProfit.orderQty,
                            orderAmnt: realProfit.orderAmnt,
                            orderQtyWithSell: realProfit.orderQtyWithSell,
                            combination: combination,
                            profit: pr,
                            netProfit: realProfit.netProfit,
                            balanceProfit: balanceProfit,
                        });
                    }
                }
            });    
        }
    });
    return data;
}

function getChainDirections(chain) {
    let bs = [];
    let ps = [];
    for (let i = 0; i < chain.length - 1; i++){
        let buyCoin = chain[i+1];
        let sellCoin = chain[i];
        let symb = getSymbol(buyCoin, sellCoin);
        if (symb) {
            setSymbols.add(symb);
            ps.push(symb);
            if (symbolInfo.assets[symb].baseAsset === buyCoin){
                bs.push('BUY');
            } else if (symbolInfo.assets[symb].quoteAsset === buyCoin){
                bs.push('SELL');
            }
        }
    }
    return {dirs: bs, pairs: ps};
}

function getSymbol(lCoin, rCoin){
    if (symbolInfo.status[lCoin + rCoin] !== undefined){
        return lCoin + rCoin;
    } else if (symbolInfo.status[rCoin + lCoin] !== undefined){
        return rCoin + lCoin;
    } else {
        return null;
    }
}

function checkProfit(pairs, directions, symbolPrices) {
    let sum = 1;
    for (let i = 0; i < pairs.length; i++) {
        sum *= (directions[i] === 'BUY') ? (1 / Number(symbolPrices[pairs[i]]) * FEE) : (Number(symbolPrices[pairs[i]]) * FEE);
    }
    return sum;
}

function generateCombinations(data) {
    let combinations = [];
    if (Object.keys(data).length > 0){
        for (let pairs = 0; pairs < arrPairs.length; pairs++){
            let combs = [];
            let sym1 = arrPairs[pairs][0];
            let sym2 = arrPairs[pairs][1];
            let sym3 = arrPairs[pairs][2];
            if (sym1 && sym2 && sym3) {
                for (let i = 0; i < data[sym1].length; i++) {
                    for (let j = 0; j < data[sym2].length; j++) {
                        for (let k = 0; k < data[sym3].length; k++) {
                            combs.push({
                                [sym1]: data[sym1][i],
                                [sym2]: data[sym2][j],
                                [sym3]: data[sym3][k]
                            });
                        }
                    }
                }
            }
            combinations.push(combs);
        }  
    }
    return combinations;
}

function getRealProfit(pairs, chains, directions, prices, balances = [], allPrices = []) {
    let goodQuantity = 0;
    let goodAmount = 0;
    let oldBalances = {};
    let newBalances = {};
    let sumFee = 0;
    let orderQty = [];
    let orderQtyWithSell = [];
    let orderAmnt = [];
    let logs = {};

    chains.forEach(c => { 
        if (c !== 'BNB') {
            let symBNB = getSymbol(c, 'BNB');
            if (symBNB) {
                prices[symBNB] = allPrices[symBNB];
            }
        }
    });

    for (let i = 0; i < pairs.length; i++){
        const amountCoin = (i === 0 && symbolInfo.assets[pairs[i]].quoteAsset === baseCoin) ? baseAmount : newBalances[chains[i]];
        if (oldBalances[chains[i]] === undefined || oldBalances[chains[i]] === 0) oldBalances[chains[i]] = amountCoin;
        if (oldBalances[chains[i+1]] === undefined) oldBalances[chains[i+1]] = 0;
        if (newBalances[chains[i+1]] === undefined) newBalances[chains[i+1]] = 0;
        const quantity = getQty(amountCoin, pairs[i], directions[i], prices, false);
        if (quantity && quantity !== undefined) {
            if (quantity.quantityBuy) {
                goodQuantity = (directions[i] === 'BUY') ? quantity.quantityBuy : quantity.notionalAsset;
                orderQty.push(quantity.quantityBuy);
                orderQtyWithSell.push(goodQuantity);
                goodAmount = (directions[i] === 'BUY') ? quantity.notionalAsset : quantity.quantityBuy;
                orderAmnt.push(goodAmount);
                newBalances[chains[i]] = (oldBalances[chains[i]] * DECIMAL_SCALE - goodAmount * DECIMAL_SCALE) / DECIMAL_SCALE;
                newBalances[chains[i+1]] = (newBalances[chains[i+1]] * DECIMAL_SCALE + goodQuantity * DECIMAL_SCALE) / DECIMAL_SCALE;
                sumFee += quantity.feeBaseCoin;

                logs[pairs[i]] = {
                    'balanceProfit': newBalances[chains[i]],
                    'price': prices[pairs[i]],
                    'amountCoin': amountCoin,
                    'quantityBuy': quantity.quantityBuy,
                    'quantitySell': quantity.quantitySell,
                    'notionalAsset': quantity.notionalAsset,
                    'goodAmount': quantity.goodAmount,
                    'feeBaseCoin': quantity.feeBaseCoin
                }

            } else return false;
        } else return false;
    }

    const profit = (newBalances[chains[0]] * DECIMAL_SCALE - oldBalances[chains[0]] * DECIMAL_SCALE) / DECIMAL_SCALE;
    const netProfit = (profit * DECIMAL_SCALE - sumFee * DECIMAL_SCALE) / DECIMAL_SCALE;

    return {profit, netProfit, orderQty, orderAmnt, orderQtyWithSell, logs};
}

function getQty(amnt, sym, direction, prices, decrease = false){

    const lotSize = symbolInfo.lots[sym];
    const notional = symbolInfo.notionals[sym];
    
    let amountQuote = decrease ? amnt * DECREASE_FACTOR : amnt;
    const asset = symbolInfo.assets[sym];
    if (direction === 'BUY' && asset.quoteAsset === 'BNB') amountQuote = amnt * ASSET_SAFETY_FACTOR;
    else if (direction === 'SELL' && asset.baseAsset === 'BNB') amountQuote = amnt * ASSET_SAFETY_FACTOR;
    if (direction === 'BUY' && asset.quoteAsset === 'BTC') amountQuote = amnt * ASSET_SAFETY_FACTOR;
    else if (direction === 'SELL' && asset.baseAsset === 'BTC') amountQuote = amnt * ASSET_SAFETY_FACTOR;

    let goodAmount = amountQuote;

    if (direction === 'BUY' && amountQuote * DECIMAL_SCALE > notional.maxNotional * DECIMAL_SCALE) {
        goodAmount = notional.maxNotional;
    } else if (direction === 'SELL' && amountQuote * prices[sym] * DECIMAL_SCALE > notional.maxNotional * DECIMAL_SCALE) {
        goodAmount = notional.maxNotional;
    }

    let feeSym;
    let symBNB;
    let feeBNB;
    let symBTC;
    let feeBTC;
    let symBaseCoin;
    let feeBaseCoin;

    feeSym = (direction === 'BUY') ? goodAmount / prices[sym] : goodAmount * prices[sym];
    feeSym = feeSym * (1-FEE);
    if (direction === 'BUY')
        symBNB = (symbolInfo.assets[sym].baseAsset !== 'BNB') ? getSymbol('BNB', symbolInfo.assets[sym].baseAsset) : getSymbol('BNB', symbolInfo.assets[sym].quoteAsset);
    else
        symBNB = (symbolInfo.assets[sym].quoteAsset !== 'BNB') ? getSymbol('BNB', symbolInfo.assets[sym].quoteAsset) : getSymbol('BNB', symbolInfo.assets[sym].baseAsset);
    
    if (symBNB) {
        if (symbolInfo.assets[symBNB].baseAsset === 'BNB') {
            feeBNB = feeSym / prices[symBNB];
        } else if (symbolInfo.assets[symBNB].quoteAsset === 'BNB') {
            feeBNB = feeSym * prices[symBNB];
        }
        symBaseCoin = getSymbol('BNB', baseCoin);
        feeBaseCoin = feeBNB * prices[symBaseCoin];
    } else {
        symBTC = getSymbol('BTC', symbolInfo.assets[sym].baseAsset);
        if (symBTC) {
            feeBTC = prices[symBTC] / prices['BNBBTC'];
            feeBNB = feeSym * feeBTC;
            symBaseCoin = getSymbol('BNB', baseCoin);
            feeBaseCoin = feeBNB * prices[symBaseCoin];
        } else {
            symBaseCoin = getSymbol(baseCoin, symbolInfo.assets[sym].baseAsset);
            if (symBaseCoin) {
                feeBaseCoin = feeSym * prices[symBaseCoin];
            }
        }
    }
    
    const quantityQuote = direction === 'BUY' ? goodAmount / prices[sym] : goodAmount;
    const nnn = ((quantityQuote * DECIMAL_SCALE - lotSize.minQty * DECIMAL_SCALE) / DECIMAL_SCALE / lotSize.stepSize).toFixed(0);
    let quantity = ((lotSize.minQty * DECIMAL_SCALE + (nnn * lotSize.stepSize) * DECIMAL_SCALE) / DECIMAL_SCALE).toFixed(lotSize.digits);
    quantity = quantity * DECIMAL_SCALE < quantityQuote * DECIMAL_SCALE ? quantity : (quantity - lotSize.stepSize).toFixed(lotSize.digits);
    quantity = quantity * DECIMAL_SCALE > lotSize.maxQty * DECIMAL_SCALE ? Number(lotSize.maxQty).toFixed(lotSize.digits) : Number(quantity).toFixed(lotSize.digits);

    const notionalAsset = quantity * prices[sym];
    if (quantity * DECIMAL_SCALE < lotSize.minQty * DECIMAL_SCALE || quantity * DECIMAL_SCALE > lotSize.maxQty * DECIMAL_SCALE) return false;
    if (notionalAsset * DECIMAL_SCALE < notional.minNotional * DECIMAL_SCALE || notionalAsset * DECIMAL_SCALE > notional.maxNotional * DECIMAL_SCALE) return false;

    const quantityBuy = quantity;
    const quantitySell = (direction === 'SELL') ? (quantity * prices[sym]).toFixed(lotSize.digits) : quantity;
    return {quantityBuy, goodAmount, quantitySell, notionalAsset, feeSym, feeBNB, feeBaseCoin, amnt};
}

const symbolPrices = workerData.basePrice;
const symbolInfo = workerData.pairsInfo;
const chains = workerData.chains;

chains.forEach(chain => {
    arrDirections.push(getChainDirections(chain).dirs);
    arrPairs.push(getChainDirections(chain).pairs);
})

const priceTable = generatePriceArrays(symbolPrices);

const allCombinations = generateCombinations(priceTable);
const totalLength = allCombinations.reduce((sum, subArr) => sum + subArr.length, 0);
const megaTable = generateMegaTable(allCombinations, chains);

console.log('');
console.log('allCombinations: ', totalLength);
console.log('megaTable:', megaTable.length);
console.log('');

parentPort.postMessage(megaTable);