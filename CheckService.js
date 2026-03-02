import OrderService from './OrderService.js';

const POLL_DELAY_MS = 200;

class CheckService {
    constructor(priceService, options = {}) {
        this.priceService = priceService;
        this.isChecking = false;
        this.pollDelayMs = options.pollDelayMs ?? POLL_DELAY_MS;
    }

    async startCheck() {
        const orderService = new OrderService();
        this.isChecking = true;
        console.log('START');
        let counter = 0;

        try {
            while (this.isChecking) {
                if (counter++ > 50) {
                    this.priceService.priceTable = null;
                    await this.priceService.getPriceTable();
                    counter = 0;
                    console.log('');
                }

                if (this.priceService.priceTable) {
                    const prices = await this.priceService.getPrices();
                    const matches = this.priceService.priceTable.filter(item => prices.includes(item.id));
                    process.stdout.write('.');
                    if (matches.length > 0) {
                        console.log(matches);
                        // Реальні ордери (розкоментувати для торгівлі):
                        const filled = await orderService.parallelOrders(
                            matches[0].pairs,
                            matches[0].dirs,
                            matches[0].orderQty,
                            matches[0].orderAmnt,
                            matches[0].orderQtyWithSell,
                        );
                        if (filled) {
                            this.isChecking = false;
                            return matches;
                        }
                        return [];
                    }
                }
                await new Promise(r => setTimeout(r, this.pollDelayMs));
            }
        } catch (error) {
            console.error('CheckService startCheck error:', error);
            this.isChecking = false;
            return [];
        }
        return [];
    }

    async stopCheck() {
        this.isChecking = false;
        console.log('STOP');
    }
}

export default CheckService;
