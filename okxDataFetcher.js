const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { HttpsProxyAgent } = require('https-proxy-agent');

class OKXDataFetcher {
    constructor(configPath = './okx-config.json') {
        this.config = this.loadConfig(configPath);
        this.axiosInstance = this.createAxiosInstance();
        this.progress = this.loadProgress();
        this.stats = {
            totalRequests: 0,
            totalDataPoints: 0,
            errors: 0,
            startTime: null
        };
    }

    loadConfig(configPath) {
        const defaultConfig = {
            api: {
                baseUrl: "https://www.okx.com/api/v5/market/history-candles",
                timeout: 30000,
                retryTimes: 3,
                retryDelay: 1000
            },
            proxy: {
                enabled: true,
                host: "127.0.0.1",
                port: 7890
            },
            data: {
                outputDir: "./data/okx",
                progressFile: "./data/okx/progress.json",
                mergeData: true,
                mergeInterval: 86400000
            },
            request: {
                limit: 300,
                delay: 100,
                maxConcurrent: 1
            },
            log: {
                level: "info",
                file: "./logs/okx-fetcher.log"
            }
        };

        try {
            if (fs.existsSync(configPath)) {
                const userConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
                return this.mergeConfig(defaultConfig, userConfig);
            }
        } catch (error) {
            this.log('warn', `加载配置文件失败，使用默认配置: ${error.message}`);
        }
        return defaultConfig;
    }

    mergeConfig(defaultConfig, userConfig) {
        const merged = { ...defaultConfig };
        for (const key in userConfig) {
            if (typeof userConfig[key] === 'object' && !Array.isArray(userConfig[key])) {
                merged[key] = { ...defaultConfig[key], ...userConfig[key] };
            } else {
                merged[key] = userConfig[key];
            }
        }
        return merged;
    }

    createAxiosInstance() {
        const options = {
            timeout: this.config.api.timeout
        };

        if (this.config.proxy.enabled) {
            const proxyUrl = `http://${this.config.proxy.host}:${this.config.proxy.port}`;
            const agent = new HttpsProxyAgent(proxyUrl);
            options.httpsAgent = agent;
            options.httpAgent = agent;
        }

        return axios.create(options);
    }

    loadProgress() {
        try {
            if (fs.existsSync(this.config.data.progressFile)) {
                return JSON.parse(fs.readFileSync(this.config.data.progressFile, 'utf8'));
            }
        } catch (error) {
            this.log('warn', `加载进度文件失败: ${error.message}`);
        }
        return {};
    }

    saveProgress() {
        try {
            const progressDir = path.dirname(this.config.data.progressFile);
            if (!fs.existsSync(progressDir)) {
                fs.mkdirSync(progressDir, { recursive: true });
            }
            fs.writeFileSync(this.config.data.progressFile, JSON.stringify(this.progress, null, 2));
        } catch (error) {
            this.log('error', `保存进度文件失败: ${error.message}`);
        }
    }

    log(level, message) {
        const timestamp = new Date().toISOString();
        const logMessage = `[${timestamp}] [${level.toUpperCase()}] ${message}`;
        
        console.log(logMessage);
        
        try {
            const logDir = path.dirname(this.config.log.file);
            if (!fs.existsSync(logDir)) {
                fs.mkdirSync(logDir, { recursive: true });
            }
            fs.appendFileSync(this.config.log.file, logMessage + '\n');
        } catch (error) {
            console.error(`写入日志文件失败: ${error.message}`);
        }
    }

    async sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    async retryRequest(url, retryTimes = this.config.api.retryTimes) {
        let lastError;
        
        for (let i = 0; i < retryTimes; i++) {
            try {
                const response = await this.axiosInstance.get(url);
                return response.data;
            } catch (error) {
                lastError = error;
                this.log('warn', `请求失败 (尝试 ${i + 1}/${retryTimes}): ${error.message}`);
                
                if (i < retryTimes - 1) {
                    await this.sleep(this.config.api.retryDelay * (i + 1));
                }
            }
        }
        
        throw lastError;
    }

    async fetchCandles(instrumentId, startTime, endTime, granularity, options = {}) {
        const {
            limit = this.config.request.limit,
            resume = true,
            onProgress = null
        } = options;

        const taskKey = `${instrumentId}_${granularity}_${startTime}_${endTime}`;
        
        let currentEndTime = endTime;
        if (resume && this.progress[taskKey]) {
            currentEndTime = this.progress[taskKey].lastTimestamp;
            this.log('info', `从断点续传: ${new Date(currentEndTime).toISOString()}`);
        }

        const allData = [];
        let requestCount = 0;

        this.stats.startTime = Date.now();
        this.log('info', `开始获取 ${instrumentId} ${granularity} 数据: ${new Date(startTime).toISOString()} - ${new Date(endTime).toISOString()}`);

        while (currentEndTime > startTime) {
            const url = `${this.config.api.baseUrl}?instId=${instrumentId}&bar=${granularity}&after=${currentEndTime}&limit=${limit}`;
            
            try {
                const data = await this.retryRequest(url);

                if (data.code === '0') {
                    const candles = data.data;

                    if (candles && candles.length > 0) {
                        const validCandles = this.validateAndDeduplicate(candles, currentEndTime);
                        
                        allData.push(...validCandles);
                        
                        currentEndTime = parseInt(candles[candles.length - 1][0]);
                        
                        this.progress[taskKey] = {
                            lastTimestamp: currentEndTime,
                            lastUpdate: Date.now(),
                            dataCount: allData.length
                        };
                        
                        if (requestCount % 10 === 0) {
                            this.saveProgress();
                        }

                        requestCount++;
                        this.stats.totalRequests++;
                        this.stats.totalDataPoints += validCandles.length;

                        if (onProgress) {
                            onProgress({
                                currentEndTime,
                                dataCount: allData.length,
                                requestCount
                            });
                        }

                        if (requestCount % 50 === 0) {
                            this.log('info', `已完成 ${requestCount} 次请求，获取 ${allData.length} 条数据`);
                        }
                    } else {
                        this.log('info', '没有更多数据');
                        break;
                    }
                } else {
                    this.log('error', `API错误: ${data.msg}`);
                    this.stats.errors++;
                    await this.sleep(this.config.api.retryDelay);
                }
            } catch (error) {
                this.log('error', `请求异常: ${error.message}`);
                this.stats.errors++;
                await this.sleep(this.config.api.retryDelay * 2);
            }

            await this.sleep(this.config.request.delay);
        }

        this.saveProgress();
        
        const sortedData = allData.sort((a, b) => parseInt(b[0]) - parseInt(a[0]));
        
        this.log('info', `获取完成: ${instrumentId} ${granularity}, 共 ${sortedData.length} 条数据`);

        return sortedData;
    }

    validateAndDeduplicate(candles, beforeTimestamp) {
        const seen = new Set();
        const valid = [];

        for (const candle of candles) {
            const timestamp = parseInt(candle[0]);
            
            if (timestamp >= beforeTimestamp) {
                continue;
            }

            if (seen.has(timestamp)) {
                continue;
            }

            if (!this.validateCandle(candle)) {
                this.log('warn', `无效K线数据: ${JSON.stringify(candle)}`);
                continue;
            }

            seen.add(timestamp);
            valid.push(candle);
        }

        return valid;
    }

    validateCandle(candle) {
        if (!Array.isArray(candle) || candle.length < 6) {
            return false;
        }

        const [timestamp, open, high, low, close, volume] = candle;
        
        if (!timestamp || isNaN(parseInt(timestamp))) {
            return false;
        }

        const prices = [open, high, low, close];
        for (const price of prices) {
            if (!price || isNaN(parseFloat(price))) {
                return false;
            }
        }

        if (parseFloat(high) < parseFloat(low)) {
            return false;
        }

        return true;
    }

    async saveData(data, instrumentId, granularity, options = {}) {
        const {
            merge = this.config.data.mergeData,
            outputDir = this.config.data.outputDir
        } = options;

        if (!fs.existsSync(outputDir)) {
            fs.mkdirSync(outputDir, { recursive: true });
        }

        if (merge) {
            const filename = `${instrumentId}_${granularity}_merged.json`;
            const filepath = path.join(outputDir, filename);
            
            let existingData = [];
            if (fs.existsSync(filepath)) {
                try {
                    existingData = JSON.parse(fs.readFileSync(filepath, 'utf8'));
                } catch (error) {
                    this.log('warn', `读取已有数据失败: ${error.message}`);
                }
            }

            const mergedData = this.mergeDataArrays(existingData, data);
            
            fs.writeFileSync(filepath, JSON.stringify(mergedData, null, 2));
            this.log('info', `数据已保存到: ${filepath}, 共 ${mergedData.length} 条`);
            
            return filepath;
        } else {
            const timestamp = Date.now();
            const filename = `${instrumentId}_${granularity}_${timestamp}.json`;
            const filepath = path.join(outputDir, filename);
            
            fs.writeFileSync(filepath, JSON.stringify(data, null, 2));
            this.log('info', `数据已保存到: ${filepath}`);
            
            return filepath;
        }
    }

    mergeDataArrays(existingData, newData) {
        const timestampMap = new Map();

        for (const candle of existingData) {
            timestampMap.set(parseInt(candle[0]), candle);
        }

        for (const candle of newData) {
            timestampMap.set(parseInt(candle[0]), candle);
        }

        return Array.from(timestampMap.values()).sort((a, b) => parseInt(b[0]) - parseInt(a[0]));
    }

    async fetchMultipleInstruments(instruments, startTime, endTime, granularities, options = {}) {
        const results = {};
        
        for (const instrumentId of instruments) {
            results[instrumentId] = {};
            
            for (const granularity of granularities) {
                try {
                    this.log('info', `\n========== 开始获取 ${instrumentId} ${granularity} ==========`);
                    
                    const data = await this.fetchCandles(instrumentId, startTime, endTime, granularity, options);
                    
                    if (data.length > 0) {
                        const filepath = await this.saveData(data, instrumentId, granularity, options);
                        results[instrumentId][granularity] = {
                            success: true,
                            count: data.length,
                            filepath
                        };
                    } else {
                        results[instrumentId][granularity] = {
                            success: false,
                            count: 0,
                            error: '无数据'
                        };
                    }
                } catch (error) {
                    this.log('error', `获取 ${instrumentId} ${granularity} 失败: ${error.message}`);
                    results[instrumentId][granularity] = {
                        success: false,
                        count: 0,
                        error: error.message
                    };
                }
            }
        }

        this.printSummary(results);
        
        return results;
    }

    printSummary(results) {
        console.log('\n========== 获取摘要 ==========');
        console.log(`总耗时: ${((Date.now() - this.stats.startTime) / 1000).toFixed(2)} 秒`);
        console.log(`总请求数: ${this.stats.totalRequests}`);
        console.log(`总数据点: ${this.stats.totalDataPoints}`);
        console.log(`错误次数: ${this.stats.errors}`);
        console.log('\n各交易对详情:');
        
        for (const [instrument, granularities] of Object.entries(results)) {
            console.log(`\n${instrument}:`);
            for (const [granularity, info] of Object.entries(granularities)) {
                const status = info.success ? '✓' : '✗';
                console.log(`  ${granularity}: ${status} ${info.count} 条数据`);
            }
        }
    }

    async fetchLatest(instrumentId, granularity, options = {}) {
        const endTime = Date.now();
        const startTime = this.getStartTimeForGranularity(granularity);
        
        this.log('info', `获取最新数据: ${instrumentId} ${granularity}`);
        
        const data = await this.fetchCandles(instrumentId, startTime, endTime, granularity, options);
        
        if (data.length > 0) {
            return await this.saveData(data, instrumentId, granularity, options);
        }
        
        return null;
    }

    getStartTimeForGranularity(granularity) {
        const now = Date.now();
        const granularityMap = {
            '1m': 7 * 24 * 60 * 60 * 1000,
            '5m': 30 * 24 * 60 * 60 * 1000,
            '15m': 60 * 24 * 60 * 60 * 1000,
            '30m': 90 * 24 * 60 * 60 * 1000,
            '1H': 180 * 24 * 60 * 60 * 1000,
            '4H': 365 * 24 * 60 * 60 * 1000,
            '1D': 3 * 365 * 24 * 60 * 60 * 1000
        };

        const duration = granularityMap[granularity] || 30 * 24 * 60 * 60 * 1000;
        return now - duration;
    }
}

function parseArgs() {
    const args = process.argv.slice(2);
    const options = {
        instrument: null,
        granularity: null,
        startTime: null,
        endTime: null,
        resume: true,
        merge: true,
        help: false
    };

    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        
        switch (arg) {
            case '-i':
            case '--instrument':
                options.instrument = args[++i];
                break;
            case '-g':
            case '--granularity':
                options.granularity = args[++i];
                break;
            case '-s':
            case '--start':
                options.startTime = new Date(args[++i]).getTime();
                break;
            case '-e':
            case '--end':
                options.endTime = new Date(args[++i]).getTime();
                break;
            case '--no-resume':
                options.resume = false;
                break;
            case '--no-merge':
                options.merge = false;
                break;
            case '-h':
            case '--help':
                options.help = true;
                break;
        }
    }

    return options;
}

function printHelp() {
    console.log(`
OKX K线数据获取工具

用法: node okxDataFetcher.js [选项]

选项:
  -i, --instrument <交易对>    指定交易对 (如 BTC-USDT)
  -g, --granularity <周期>     指定K线周期 (如 1H, 1D)
  -s, --start <日期>           开始日期 (如 2024-01-01)
  -e, --end <日期>             结束日期 (如 2024-12-31)
  --no-resume                  禁用断点续传
  --no-merge                   禁用数据合并
  -h, --help                   显示帮助信息

示例:
  # 获取 BTC-USDT 1小时数据
  node okxDataFetcher.js -i BTC-USDT -g 1H -s 2024-01-01 -e 2024-12-31

  # 获取多个交易对的数据 (修改代码中的配置)
  node okxDataFetcher.js

  # 获取最新数据
  node okxDataFetcher.js -i BTC-USDT -g 1H
`);
}

async function main() {
    const options = parseArgs();

    if (options.help) {
        printHelp();
        return;
    }

    const fetcher = new OKXDataFetcher();

    try {
        if (options.instrument && options.granularity) {
            const endTime = options.endTime || Date.now();
            const startTime = options.startTime || fetcher.getStartTimeForGranularity(options.granularity);

            const data = await fetcher.fetchCandles(
                options.instrument,
                startTime,
                endTime,
                options.granularity,
                { resume: options.resume }
            );

            if (data.length > 0) {
                await fetcher.saveData(data, options.instrument, options.granularity, { merge: options.merge });
            }
        } else {
            const config = fetcher.config;
            const instruments = config.defaultInstruments || ['BTC-USDT'];
            const granularities = config.defaultGranularities || ['1H'];
            const endTime = options.endTime || Date.now();
            const startTime = options.startTime || new Date('2018-01-01').getTime();

            await fetcher.fetchMultipleInstruments(
                instruments,
                startTime,
                endTime,
                granularities,
                { resume: options.resume, merge: options.merge }
            );
        }
    } catch (error) {
        fetcher.log('error', `程序异常: ${error.message}`);
        console.error(error);
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}

module.exports = OKXDataFetcher;
