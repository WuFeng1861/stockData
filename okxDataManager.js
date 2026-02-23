const OKXDataFetcher = require('./okxDataFetcher');
const OKXDataImporter = require('./okxImportData');
const path = require('path');
const fs = require('fs');
const mysql = require('mysql2/promise');

class OKXDataManager {
    constructor() {
        this.fetcher = new OKXDataFetcher();
        this.importer = null;
        this.config = this.fetcher.config;
        
        this.symbols = this.config.defaultInstruments || [
            'BTC-USDT', 'ETH-USDT', 'BNB-USDT', 
            'SOL-USDT', 'DOGE-USDT', 'LINK-USDT'
        ];
        this.granularities = this.config.defaultGranularities || ['1H', '1D'];
        
        this.dbConfig = {
            host: 'localhost',
            user: 'root',
            password: '666666',
            database: 'crypto_data'
        };
    }

    log(message) {
        const timestamp = new Date().toISOString();
        console.log(`[${timestamp}] ${message}`);
    }

    async getLatestTimestampFromDB(symbol, granularity) {
        const connection = await mysql.createConnection(this.dbConfig);
        
        try {
            const [pairRows] = await connection.query(
                'SELECT id FROM trading_pairs WHERE symbol = ?',
                [symbol]
            );
            
            if (pairRows.length === 0) {
                return null;
            }
            
            const pairId = pairRows[0].id;
            
            const [tfRows] = await connection.query(
                'SELECT id FROM timeframes WHERE name = ?',
                [granularity]
            );
            
            if (tfRows.length === 0) {
                return null;
            }
            
            const timeframeId = tfRows[0].id;
            
            const [dataRows] = await connection.query(
                'SELECT MAX(timestamp) as max_ts FROM price_data WHERE pair_id = ? AND timeframe_id = ?',
                [pairId, timeframeId]
            );
            
            return dataRows[0].max_ts || null;
        } finally {
            await connection.end();
        }
    }

    async getLatestTimestampFromFile(symbol, granularity) {
        const filepath = path.join(
            this.config.data.outputDir || './data/okx',
            `${symbol}_${granularity}_merged.json`
        );
        
        if (!fs.existsSync(filepath)) {
            return null;
        }
        
        try {
            const data = JSON.parse(fs.readFileSync(filepath, 'utf8'));
            if (data && data.length > 0) {
                return parseInt(data[0][0]);
            }
        } catch (error) {
            this.log(`读取文件失败: ${error.message}`);
        }
        
        return null;
    }

    async getStartTime(symbol, granularity) {
        const dbTimestamp = await this.getLatestTimestampFromDB(symbol, granularity);
        const fileTimestamp = await this.getLatestTimestampFromFile(symbol, granularity);
        
        const latestTimestamp = Math.max(
            dbTimestamp || 0,
            fileTimestamp || 0
        );
        
        if (latestTimestamp > 0) {
            return latestTimestamp;
        }
        
        return new Date('2025-08-01').getTime();
    }

    async fetchAllData(startTime, endTime, autoDetect = false) {
        this.log('========== 开始获取所有数据 ==========');
        
        const results = {};
        let totalRecords = 0;

        for (const symbol of this.symbols) {
            results[symbol] = {};
            
            for (const granularity of this.granularities) {
                this.log(`\n获取 ${symbol} ${granularity}...`);
                
                try {
                    let start = startTime;
                    
                    if (autoDetect) {
                        const detectedStart = await this.getStartTime(symbol, granularity);
                        start = Math.max(startTime || 0, detectedStart);
                        
                        if (detectedStart > 0) {
                            this.log(`检测到最新数据: ${new Date(detectedStart).toISOString()}`);
                        }
                    }
                    
                    if (start >= endTime) {
                        this.log(`- ${symbol} ${granularity}: 数据已是最新，跳过`);
                        results[symbol][granularity] = {
                            success: true,
                            count: 0,
                            skipped: true
                        };
                        continue;
                    }
                    
                    const data = await this.fetcher.fetchCandles(
                        symbol,
                        start,
                        endTime,
                        granularity
                    );
                    
                    if (data.length > 0) {
                        const filepath = await this.fetcher.saveData(data, symbol, granularity);
                        results[symbol][granularity] = {
                            success: true,
                            count: data.length,
                            filepath
                        };
                        totalRecords += data.length;
                        this.log(`✓ ${symbol} ${granularity}: ${data.length} 条数据`);
                    } else {
                        results[symbol][granularity] = {
                            success: true,
                            count: 0
                        };
                        this.log(`- ${symbol} ${granularity}: 无新数据`);
                    }
                } catch (error) {
                    results[symbol][granularity] = {
                        success: false,
                        error: error.message
                    };
                    this.log(`✗ ${symbol} ${granularity}: ${error.message}`);
                }
            }
        }

        this.log(`\n========== 获取完成 ==========`);
        this.log(`总数据量: ${totalRecords} 条`);
        
        return results;
    }

    async importAllData() {
        this.log('\n========== 开始导入数据到数据库 ==========');
        
        this.importer = new OKXDataImporter(this.dbConfig);

        await this.importer.connect();

        const dataDir = path.resolve(this.config.data.outputDir || './data/okx');
        const stats = await this.importer.importDirectory(dataDir, {
            incremental: true,
            batchSize: 1000
        });

        await this.importer.disconnect();
        
        this.log(`\n========== 导入完成 ==========`);
        this.log(`成功文件: ${stats.successFiles}`);
        this.log(`插入记录: ${stats.insertedRecords}`);
        this.log(`跳过记录: ${stats.skippedRecords}`);

        return stats;
    }

    async showStats() {
        this.log('\n========== 数据库统计 ==========');
        
        this.importer = new OKXDataImporter(this.dbConfig);

        await this.importer.connect();
        await this.importer.printDatabaseStats();
        await this.importer.disconnect();
    }

    async run(options = {}) {
        const {
            fetch = true,
            import: doImport = true,
            startTime = null,
            endTime = Date.now(),
            showStats = true,
            autoDetect = true
        } = options;

        this.log('OKX 数据管理工具启动');
        this.log(`交易对: ${this.symbols.join(', ')}`);
        this.log(`时间周期: ${this.granularities.join(', ')}`);

        if (fetch) {
            if (autoDetect && !startTime) {
                this.log('自动检测最新数据时间...');
            }
            
            await this.fetchAllData(startTime, endTime, autoDetect && !startTime);
        }

        if (doImport) {
            await this.importAllData();
        }

        if (showStats) {
            await this.showStats();
        }

        this.log('\n所有任务完成！');
    }
}

function parseArgs() {
    const args = process.argv.slice(2);
    const options = {
        fetch: true,
        import: true,
        startTime: null,
        endTime: Date.now(),
        showStats: true,
        autoDetect: true,
        help: false
    };

    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        
        switch (arg) {
            case '--fetch-only':
                options.import = false;
                options.showStats = false;
                break;
            case '--import-only':
                options.fetch = false;
                break;
            case '-s':
            case '--start':
                options.startTime = new Date(args[++i]).getTime();
                options.autoDetect = false;
                break;
            case '-e':
            case '--end':
                options.endTime = new Date(args[++i]).getTime();
                break;
            case '--no-stats':
                options.showStats = false;
                break;
            case '--no-auto':
                options.autoDetect = false;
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
OKX 数据管理工具 - 一键获取和导入数据

用法: node okxDataManager.js [选项]

选项:
  --fetch-only       仅获取数据，不导入数据库
  --import-only      仅导入已有数据，不获取新数据
  -s, --start <日期> 开始日期 (默认: 自动检测最新数据时间)
  -e, --end <日期>   结束日期 (默认: 当前时间)
  --no-auto          禁用自动检测，从默认时间开始
  --no-stats         不显示数据库统计
  -h, --help         显示帮助信息

示例:
  # 更新数据（自动检测最新时间，推荐）
  node okxDataManager.js

  # 仅获取数据
  node okxDataManager.js --fetch-only

  # 仅导入已有数据
  node okxDataManager.js --import-only

  # 指定时间范围
  node okxDataManager.js -s 2026-02-24 -e 2026-03-01

配置文件: okx-config.json
  - 修改 proxy 设置代理
  - 修改 defaultInstruments 设置交易对
  - 修改 defaultGranularities 设置时间周期
`);
}

async function main() {
    const options = parseArgs();

    if (options.help) {
        printHelp();
        return;
    }

    const manager = new OKXDataManager();

    try {
        await manager.run(options);
    } catch (error) {
        console.error(`执行失败: ${error.message}`);
        console.error(error);
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}

module.exports = OKXDataManager;
