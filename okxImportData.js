const fs = require('fs').promises;
const path = require('path');
const mysql = require('mysql2/promise');

class OKXDataImporter {
    constructor(config = {}) {
        this.dbConfig = {
            host: config.host || 'localhost',
            user: config.user || 'root',
            password: config.password || '666666',
            database: config.database || 'crypto_data',
            charset: 'utf8mb4'
        };
        this.connection = null;
        this.stats = {
            totalFiles: 0,
            successFiles: 0,
            failedFiles: 0,
            totalRecords: 0,
            insertedRecords: 0,
            skippedRecords: 0
        };
        this.importProgressFile = config.progressFile || './data/okx/import_progress.json';
        this.importProgress = this.loadImportProgress();
    }

    loadImportProgress() {
        try {
            if (fs.existsSync(this.importProgressFile)) {
                const data = require('fs').readFileSync(this.importProgressFile, 'utf8');
                return JSON.parse(data);
            }
        } catch (error) {
            console.warn(`加载导入进度失败: ${error.message}`);
        }
        return {};
    }

    saveImportProgress() {
        try {
            const dir = path.dirname(this.importProgressFile);
            if (!require('fs').existsSync(dir)) {
                require('fs').mkdirSync(dir, { recursive: true });
            }
            require('fs').writeFileSync(this.importProgressFile, JSON.stringify(this.importProgress, null, 2));
        } catch (error) {
            console.error(`保存导入进度失败: ${error.message}`);
        }
    }

    async connect() {
        this.connection = await mysql.createConnection(this.dbConfig);
        console.log('数据库连接成功');
    }

    async disconnect() {
        if (this.connection) {
            await this.connection.end();
            console.log('数据库连接已关闭');
        }
    }

    parseFileName(fileName) {
        const baseName = path.basename(fileName, '.json');
        
        const mergedMatch = baseName.match(/^(.+)-(.+)_(.+)_merged$/);
        if (mergedMatch) {
            return {
                symbol: `${mergedMatch[1]}-${mergedMatch[2]}`,
                baseAsset: mergedMatch[1],
                quoteAsset: mergedMatch[2],
                timeframe: mergedMatch[3],
                isMerged: true
            };
        }
        
        const legacyMatch = baseName.match(/^(.+)-(.+)_(.+)-(\d+)-(\d+)$/);
        if (legacyMatch) {
            return {
                symbol: `${legacyMatch[1]}-${legacyMatch[2]}`,
                baseAsset: legacyMatch[1],
                quoteAsset: legacyMatch[2],
                timeframe: legacyMatch[3],
                startTimestamp: parseInt(legacyMatch[4]),
                count: parseInt(legacyMatch[5]),
                isMerged: false
            };
        }
        
        return null;
    }

    async getOrCreatePairId(symbol, baseAsset, quoteAsset) {
        const [rows] = await this.connection.query(
            'SELECT id FROM trading_pairs WHERE symbol = ?',
            [symbol]
        );
        
        if (rows.length > 0) {
            return rows[0].id;
        }
        
        const [result] = await this.connection.query(
            'INSERT INTO trading_pairs (symbol, base_asset, quote_asset) VALUES (?, ?, ?)',
            [symbol, baseAsset, quoteAsset]
        );
        
        console.log(`创建新交易对: ${symbol}`);
        return result.insertId;
    }

    async getTimeframeId(timeframe) {
        const [rows] = await this.connection.query(
            'SELECT id FROM timeframes WHERE name = ?',
            [timeframe]
        );
        
        if (rows.length > 0) {
            return rows[0].id;
        }
        
        const [result] = await this.connection.query(
            'INSERT INTO timeframes (name, description) VALUES (?, ?)',
            [timeframe, `${timeframe} 周期`]
        );
        
        console.log(`创建新时间周期: ${timeframe}`);
        return result.insertId;
    }

    async getLastTimestamp(pairId, timeframeId) {
        const [rows] = await this.connection.query(
            'SELECT MAX(timestamp) as last_ts FROM price_data WHERE pair_id = ? AND timeframe_id = ?',
            [pairId, timeframeId]
        );
        
        return rows[0].last_ts || 0;
    }

    async importFile(filePath, options = {}) {
        const { incremental = true, batchSize = 1000 } = options;
        
        try {
            const fileInfo = this.parseFileName(filePath);
            if (!fileInfo) {
                console.warn(`无法解析文件名: ${path.basename(filePath)}`);
                return { success: false, error: '无法解析文件名' };
            }
            
            const fileContent = await fs.readFile(filePath, 'utf8');
            const data = JSON.parse(fileContent);
            
            if (!Array.isArray(data) || data.length === 0) {
                console.warn(`文件无有效数据: ${path.basename(filePath)}`);
                return { success: false, error: '无有效数据' };
            }
            
            const pairId = await this.getOrCreatePairId(
                fileInfo.symbol,
                fileInfo.baseAsset,
                fileInfo.quoteAsset
            );
            const timeframeId = await this.getTimeframeId(fileInfo.timeframe);
            
            let dataToImport = data;
            
            if (incremental) {
                const lastTimestamp = await this.getLastTimestamp(pairId, timeframeId);
                dataToImport = data.filter(item => parseInt(item[0]) > lastTimestamp);
                
                if (dataToImport.length === 0) {
                    console.log(`无新数据需要导入: ${path.basename(filePath)}`);
                    return { success: true, inserted: 0, skipped: data.length };
                }
                
                console.log(`增量导入: ${dataToImport.length}/${data.length} 条新数据`);
            }
            
            dataToImport.sort((a, b) => parseInt(a[0]) - parseInt(b[0]));
            
            let inserted = 0;
            let skipped = 0;
            
            for (let i = 0; i < dataToImport.length; i += batchSize) {
                const batch = dataToImport.slice(i, i + batchSize);
                
                const values = batch.map(item => [
                    pairId,
                    timeframeId,
                    item[0],
                    item[1],
                    item[2],
                    item[3],
                    item[4],
                    item[5],
                    item[6] || item[5],
                    item[7] || item[5],
                    item[8] || 1
                ]);
                
                const query = `
                    INSERT IGNORE INTO price_data 
                    (pair_id, timeframe_id, timestamp, open_price, high_price, low_price, close_price, volume, volume_currency, volume_currency_quote, confirmed) 
                    VALUES ?
                `;
                
                const [result] = await this.connection.query(query, [values]);
                inserted += result.affectedRows;
                skipped += batch.length - result.affectedRows;
                
                if ((i + batchSize) % 5000 === 0 || i + batchSize >= dataToImport.length) {
                    console.log(`导入进度: ${Math.min(i + batchSize, dataToImport.length)}/${dataToImport.length}`);
                }
            }
            
            this.importProgress[filePath] = {
                lastImport: Date.now(),
                recordCount: data.length,
                insertedCount: inserted
            };
            this.saveImportProgress();
            
            console.log(`导入成功: ${path.basename(filePath)} - 插入 ${inserted} 条, 跳过 ${skipped} 条`);
            
            return { success: true, inserted, skipped, total: data.length };
            
        } catch (error) {
            console.error(`导入失败: ${path.basename(filePath)} - ${error.message}`);
            return { success: false, error: error.message };
        }
    }

    async importDirectory(dirPath, options = {}) {
        const { pattern = /\.json$/, recursive = true } = options;
        
        console.log(`\n========== 开始导入目录: ${dirPath} ==========`);
        
        const files = await this.getAllJsonFiles(dirPath, recursive, pattern);
        
        console.log(`找到 ${files.length} 个JSON文件\n`);
        this.stats.totalFiles = files.length;
        
        for (let i = 0; i < files.length; i++) {
            const filePath = files[i];
            console.log(`\n[${i + 1}/${files.length}] 处理: ${path.basename(filePath)}`);
            
            const result = await this.importFile(filePath, options);
            
            if (result.success) {
                this.stats.successFiles++;
                this.stats.insertedRecords += result.inserted || 0;
                this.stats.skippedRecords += result.skipped || 0;
                this.stats.totalRecords += result.total || 0;
            } else {
                this.stats.failedFiles++;
            }
        }
        
        this.printSummary();
        return this.stats;
    }

    async getAllJsonFiles(dirPath, recursive, pattern) {
        const files = [];
        
        async function scanDir(currentPath) {
            const entries = await fs.readdir(currentPath, { withFileTypes: true });
            
            for (const entry of entries) {
                const fullPath = path.join(currentPath, entry.name);
                
                if (entry.isDirectory() && recursive) {
                    await scanDir(fullPath);
                } else if (entry.isFile() && pattern.test(entry.name)) {
                    files.push(fullPath);
                }
            }
        }
        
        await scanDir(dirPath);
        return files;
    }

    async importMultipleFiles(filePaths, options = {}) {
        console.log(`\n========== 开始导入 ${filePaths.length} 个文件 ==========`);
        
        this.stats.totalFiles = filePaths.length;
        
        for (let i = 0; i < filePaths.length; i++) {
            const filePath = filePaths[i];
            console.log(`\n[${i + 1}/${filePaths.length}] 处理: ${path.basename(filePath)}`);
            
            const result = await this.importFile(filePath, options);
            
            if (result.success) {
                this.stats.successFiles++;
                this.stats.insertedRecords += result.inserted || 0;
                this.stats.skippedRecords += result.skipped || 0;
                this.stats.totalRecords += result.total || 0;
            } else {
                this.stats.failedFiles++;
            }
        }
        
        this.printSummary();
        return this.stats;
    }

    async importSymbol(symbol, timeframe, options = {}) {
        const dataDir = options.dataDir || './data/okx';
        const fileName = `${symbol}_${timeframe}_merged.json`;
        const filePath = path.join(dataDir, fileName);
        
        if (!require('fs').existsSync(filePath)) {
            console.error(`文件不存在: ${filePath}`);
            return { success: false, error: '文件不存在' };
        }
        
        console.log(`\n========== 导入 ${symbol} ${timeframe} ==========`);
        
        const result = await this.importFile(filePath, options);
        
        if (result.success) {
            this.stats.successFiles = 1;
            this.stats.insertedRecords = result.inserted || 0;
            this.stats.skippedRecords = result.skipped || 0;
            this.stats.totalRecords = result.total || 0;
        } else {
            this.stats.failedFiles = 1;
        }
        
        return result;
    }

    printSummary() {
        console.log('\n========== 导入摘要 ==========');
        console.log(`总文件数: ${this.stats.totalFiles}`);
        console.log(`成功: ${this.stats.successFiles}`);
        console.log(`失败: ${this.stats.failedFiles}`);
        console.log(`总记录数: ${this.stats.totalRecords}`);
        console.log(`插入记录: ${this.stats.insertedRecords}`);
        console.log(`跳过记录: ${this.stats.skippedRecords}`);
    }

    async getDatabaseStats() {
        const [pairCount] = await this.connection.query('SELECT COUNT(*) as count FROM trading_pairs');
        const [timeframeCount] = await this.connection.query('SELECT COUNT(*) as count FROM timeframes');
        const [dataCount] = await this.connection.query('SELECT COUNT(*) as count FROM price_data');
        const [dataRange] = await this.connection.query(`
            SELECT 
                tp.symbol,
                tf.name as timeframe,
                COUNT(*) as record_count,
                FROM_UNIXTIME(MIN(pd.timestamp)/1000) as start_time,
                FROM_UNIXTIME(MAX(pd.timestamp)/1000) as end_time
            FROM price_data pd
            JOIN trading_pairs tp ON pd.pair_id = tp.id
            JOIN timeframes tf ON pd.timeframe_id = tf.id
            GROUP BY tp.symbol, tf.name
            ORDER BY tp.symbol, tf.name
        `);
        
        return {
            pairCount: pairCount[0].count,
            timeframeCount: timeframeCount[0].count,
            dataCount: dataCount[0].count,
            dataRange: dataRange
        };
    }

    async printDatabaseStats() {
        const stats = await this.getDatabaseStats();
        
        console.log('\n========== 数据库统计 ==========');
        console.log(`交易对数量: ${stats.pairCount}`);
        console.log(`时间周期数量: ${stats.timeframeCount}`);
        console.log(`总数据记录: ${stats.dataCount}`);
        console.log('\n各交易对数据范围:');
        
        for (const row of stats.dataRange) {
            console.log(`  ${row.symbol} ${row.timeframe}: ${row.record_count} 条 (${row.start_time} ~ ${row.end_time})`);
        }
    }
}

function parseArgs() {
    const args = process.argv.slice(2);
    const options = {
        dir: null,
        file: null,
        symbol: null,
        timeframe: null,
        incremental: true,
        batchSize: 1000,
        recursive: true,
        stats: false,
        help: false,
        dbConfig: {
            host: 'localhost',
            user: 'root',
            password: '666666',
            database: 'crypto_data'
        }
    };

    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        
        switch (arg) {
            case '-d':
            case '--dir':
                options.dir = args[++i];
                break;
            case '-f':
            case '--file':
                options.file = args[++i];
                break;
            case '-s':
            case '--symbol':
                options.symbol = args[++i];
                break;
            case '-t':
            case '--timeframe':
                options.timeframe = args[++i];
                break;
            case '--full':
                options.incremental = false;
                break;
            case '--batch-size':
                options.batchSize = parseInt(args[++i]);
                break;
            case '--no-recursive':
                options.recursive = false;
                break;
            case '--stats':
                options.stats = true;
                break;
            case '--host':
                options.dbConfig.host = args[++i];
                break;
            case '--user':
                options.dbConfig.user = args[++i];
                break;
            case '--password':
                options.dbConfig.password = args[++i];
                break;
            case '--database':
                options.dbConfig.database = args[++i];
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
OKX 数据导入工具

用法: node okxImportData.js [选项]

选项:
  -d, --dir <目录>          导入指定目录下的所有JSON文件
  -f, --file <文件>         导入单个文件
  -s, --symbol <交易对>     导入指定交易对的数据 (需配合 -t 使用)
  -t, --timeframe <周期>    导入指定时间周期的数据 (需配合 -s 使用)
  --full                    全量导入 (默认增量导入)
  --batch-size <数量>       批量插入大小 (默认 1000)
  --no-recursive            不递归扫描子目录
  --stats                   显示数据库统计信息
  --host <主机>             数据库主机 (默认 localhost)
  --user <用户>             数据库用户 (默认 root)
  --password <密码>         数据库密码 (默认 666666)
  --database <数据库>       数据库名称 (默认 crypto_data)
  -h, --help                显示帮助信息

示例:
  # 导入指定目录
  node okxImportData.js -d ./data/okx

  # 导入单个文件
  node okxImportData.js -f ./data/okx/BTC-USDT_1H_merged.json

  # 导入指定交易对和周期
  node okxImportData.js -s BTC-USDT -t 1H

  # 全量导入
  node okxImportData.js -d ./data/okx --full

  # 显示数据库统计
  node okxImportData.js --stats
`);
}

async function main() {
    const options = parseArgs();

    if (options.help) {
        printHelp();
        return;
    }

    const importer = new OKXDataImporter(options.dbConfig);

    try {
        await importer.connect();

        if (options.stats) {
            await importer.printDatabaseStats();
            return;
        }

        if (options.file) {
            await importer.importFile(options.file, {
                incremental: options.incremental,
                batchSize: options.batchSize
            });
        } else if (options.symbol && options.timeframe) {
            await importer.importSymbol(options.symbol, options.timeframe, {
                incremental: options.incremental,
                batchSize: options.batchSize
            });
        } else if (options.dir) {
            await importer.importDirectory(options.dir, {
                incremental: options.incremental,
                batchSize: options.batchSize,
                recursive: options.recursive
            });
        } else {
            const defaultDir = './data/okx';
            if (require('fs').existsSync(defaultDir)) {
                await importer.importDirectory(defaultDir, {
                    incremental: options.incremental,
                    batchSize: options.batchSize,
                    recursive: options.recursive
                });
            } else {
                console.log('未指定导入目标，使用 --help 查看帮助');
            }
        }

    } catch (error) {
        console.error(`导入过程出错: ${error.message}`);
        console.error(error);
        process.exit(1);
    } finally {
        await importer.disconnect();
    }
}

if (require.main === module) {
    main();
}

module.exports = OKXDataImporter;
