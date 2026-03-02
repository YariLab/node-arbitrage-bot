import { Spot } from '@binance/connector';
import fs from 'fs';

const configPath = './config.json';
const configData = fs.readFileSync(configPath, 'utf8');
const config = JSON.parse(configData);

function safeResponse(error) {
    return error.response ?? {
        status: 500,
        statusText: error.message ?? 'Unknown error',
        data: { msg: 'Unknown error', code: -1 },
    };
}

function isFilled(result) {
    return result?.status && result.response?.status === 'FILLED';
}

class OrderService {
    constructor() {
        this.apiKey = config.BINANCE_API_KEY;
        this.apiSecret = config.BINANCE_API_SECRET;
        if (!this.apiKey || !this.apiSecret) {
            throw new Error("API keys not found in config.json.");
        }
        this.client = new Spot(this.apiKey, this.apiSecret);
    }

    async order(symbol, side, qty) {
        try {
            const response = await this.client.newOrder(symbol, side, 'MARKET', { quantity: qty });
            console.log('OK', response.data);
            return response;
        } catch (error) {
            return safeResponse(error);
        }
    }

    async nextOrder(pairs, directions, quantity) {
        const resOrder = await this.order(pairs, directions, quantity);
        return this.responseResult(resOrder, 'nextOrder');
    }

    async parallelOrders(pairs, directions, quantities, amounts, orderQtyWithSell) {
        try {
            console.log(pairs[0], directions[0], quantities[0]);
            console.log(pairs[1], directions[1], quantities[1]);
            console.log(pairs[2], directions[2], quantities[2]);
            console.log('');
            const [o1, o2, o3] = await Promise.all([
                this.nextOrder(pairs[0], directions[0], quantities[0]),
                this.nextOrder(pairs[1], directions[1], quantities[1]),
                this.nextOrder(pairs[2], directions[2], quantities[2]),
            ]);
            const results = [o1, o2, o3];
            results.forEach((o, idx) => {
                const qty = directions[idx] === 'BUY' ? quantities[idx] : orderQtyWithSell[idx];
                console.log(`Order ${idx + 1}`, pairs[idx], amounts[idx], '->', qty, '=', isFilled(o) ? 'OK' : 'Not');
            });
            return true;
        } catch (error) {
            console.error('Error while executing requests:', error);
            return false;
        }
    }

    responseResult(response, name = '') {
        if (!response) return { status: false, command: null, response: null };
        if (response.status === 200) {
            return { status: true, command: null, response: response.data };
        }
        if ((response.status === 401 || response.status === 400)
            && (response.statusText === 'Unauthorized' || response.statusText === '')
            && response.data?.code === -2015
            && response.data?.msg === 'Invalid API-key, IP, or permissions for action.') {
            console.log(name, 'Unauthorized!', response.data.msg, '\r\n');
            return { status: false, command: null, response };
        }
        if (response.status === 400) {
            const msg = response.data?.msg;
            if (msg === 'Account has insufficient balance for requested action.') {
                return { status: false, command: 'quantity-', response: msg };
            }
            if (msg?.includes("Illegal characters found in parameter 'quantity'")) {
                console.log(name, 'Check quantity!', msg);
                return { status: false, command: null, response: msg };
            }
            console.log(name, 'ERROR1!', response.status, response.statusText, response.data);
            return { status: false, command: null, response: response.data };
        }
        console.log(name, 'ERROR2!', response.status, response.statusText, response.data);
        return { status: false, command: null, response: response.data };
    }
}

export default OrderService;
