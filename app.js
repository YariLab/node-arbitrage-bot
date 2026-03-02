import express from 'express';
import PriceService from './PriceService.js';
import CheckService from './CheckService.js';
import CheckBalance from './CheckBalance.js';
import fs from 'fs';

const configPath = './config.json';
const configData = fs.readFileSync(configPath, 'utf8');
const config = JSON.parse(configData);

class CryptoPriceApp {
    constructor() {
        this.app = express();
        this.config = config;
        this.priceTable = [];
        this.chains = [];
        this.priceService = null;
        this.checkService = null;
        this.checkBalance = null;
        this.prevBalance = null;
        this.setupRoutes();
    }

    async initServicesIfNeeded() {
        if (!this.checkBalance) {
            this.checkBalance = new CheckBalance();
        }
        this.chains = [...this.config.CHAINS];
        if (!this.priceService) {
            this.priceService = new PriceService(this.chains);
        }
        if (!this.priceService.loaded || !this.priceService.priceTable) {
            this.priceTable = await this.priceService.getPriceTable();
        }
    }

    setupRoutes() {
        this.app.get('/status', async (req, res) => {
            const s = this.getStatus();
            res.status(s.code).send(s.response);
        });

        this.app.get('/balance', async (req, res) => {
            try {
                this.prevBalance = this.checkBalance;
                this.checkBalance = new CheckBalance();
                const nzBalance = await this.checkBalance.getNonZeroBalances();
                res.status(200).json(nzBalance);
            } catch (error) {
                console.error('Error fetching user balance:', error);
                res.status(500).send('Internal Server Error');
            }
        });

        this.app.get('/generatePriceTable', async (req, res) => {
            try {
                this.chains = [...this.config.CHAINS];
                this.priceService = new PriceService(this.chains);
                this.priceTable = await this.priceService.getPriceTable();
                res.json(this.priceTable);
            } catch (error) {
                console.error('Error fetching price table:', error);
                res.status(500).send('Internal Server Error');
            }
        });

        this.app.get('/start', async (req, res) => {
            try {
                await this.initServicesIfNeeded();
                const s = this.getStatus();
                if (!s.isReady) {
                    res.status(s.code).send(s.response);
                    return;
                }

                const selectedBalances = await this.checkBalance.getBalancesOfSymbols(this.chains);
                console.log('Selected Balances:', selectedBalances);
                const prices = await this.priceService.getPriceData();
                const balancesWithValuesInUSDT = await this.checkBalance.getBalancesWithValuesInUSDT(selectedBalances, prices);
                console.log('Balances with Values in USDT:', balancesWithValuesInUSDT);

                if (!this.checkService) {
                    this.checkService = new CheckService(this.priceService);
                }
                if (!this.checkService.isChecking) {
                    const matches = await this.checkService.startCheck();

                    if (matches.length > 0) {
                        this.checkService = null;
                        const newSelectedBalances = await this.checkBalance.getBalancesOfSymbols(matches[0].chain);
                        const newPrices = await this.priceService.getPriceData();
                        const newBalancesWithValuesInUSDT = await this.checkBalance.getBalancesWithValuesInUSDT(newSelectedBalances, newPrices);
                        console.log('Balances with Values in USDT:', newBalancesWithValuesInUSDT);

                        const chain = matches[0].chain;
                        const profit = chain.reduce((acc, coin, i) => {
                            const oldB = parseFloat(balancesWithValuesInUSDT[coin].balance);
                            const oldU = parseFloat(balancesWithValuesInUSDT[coin].valueInUSDT);
                            const newB = parseFloat(newBalancesWithValuesInUSDT[coin].balance);
                            const newU = parseFloat(newBalancesWithValuesInUSDT[coin].valueInUSDT);
                            acc[coin] = { profit: (newB - oldB).toFixed(8), '$': (newU - oldU).toFixed(8) };
                            return acc;
                        }, {});
                        console.log('\n', profit);
                    }
                    res.json(matches);
                } else {
                    res.status(s.code).send(s.response);
                }
            } catch (error) {
                console.error('Error fetching price table:', error);
                res.status(500).send('Internal Server Error');
            }
        });

        this.app.get('/stop', async (req, res) => {
            try {
                const s = this.getStatus();
                if (s.isReady) {
                    if (this.checkService?.isChecking) {
                        await this.checkService.stopCheck();
                    }
                    res.send();
                } else {
                    res.status(s.code).send(s.response);
                }
            } catch (error) {
                console.error('Error on stop:', error);
                res.status(500).send('Internal Server Error');
            }
        });

        this.app.use((req, res) => {
            res.status(400).send('Bad Request');
        });
    }

    startServer(port) {
        this.app.listen(port, () => {
            console.log(`Server is running on port ${port}`);
        });
    }

    getStatus() {
        if (this.priceService?.loaded) {
            return { code: 200, response: 'Loaded', isReady: true };
        }
        if (this.priceService && !this.priceService.loaded) {
            return { code: 204, response: 'Loading...', isReady: false };
        }
        return { code: 503, response: 'PriceService Unavailable', isReady: false };
    }
}

const cryptoPriceApp = new CryptoPriceApp();
cryptoPriceApp.startServer(3000);
