const fs = require('fs').promises;
const path = require('path');
const mysql = require('mysql2/promise');

// 数据库配置
const dbConfig = {
  host: 'localhost',
  user: 'root',
  password: '666666', // 请修改为你的MySQL密码
  database: 'crypto_data'
};

// 解析文件名以获取交易对和时间周期信息
function parseFileName(fileName) {
  // 例如: BNB-USDT_1D-1671552000000-300.json
  const parts = path.basename(fileName, '.json').split('_');
  const pairInfo = parts[0].split('-');
  const timeframeInfo = parts[1].split('-');
  
  return {
    symbol: parts[0],
    baseAsset: pairInfo[0],
    quoteAsset: pairInfo[1],
    timeframe: timeframeInfo[0],
    startTimestamp: parseInt(timeframeInfo[1]),
    count: parseInt(timeframeInfo[2])
  };
}

// 获取或创建交易对ID
async function getOrCreatePairId(connection, symbol, baseAsset, quoteAsset) {
  const [rows] = await connection.query(
    'SELECT id FROM trading_pairs WHERE symbol = ?',
    [symbol]
  );
  
  if (rows.length > 0) {
    return rows[0].id;
  }
  
  const [result] = await connection.query(
    'INSERT INTO trading_pairs (symbol, base_asset, quote_asset) VALUES (?, ?, ?)',
    [symbol, baseAsset, quoteAsset]
  );
  
  return result.insertId;
}

// 获取时间周期ID
async function getTimeframeId(connection, timeframe) {
  const [rows] = await connection.query(
    'SELECT id FROM timeframes WHERE name = ?',
    [timeframe]
  );
  
  if (rows.length > 0) {
    return rows[0].id;
  }
  
  // 如果没有找到时间周期，则创建一个新的
  const [result] = await connection.query(
    'INSERT INTO timeframes (name, description) VALUES (?, ?)',
    [timeframe, `${timeframe} 周期`]
  );
  
  return result.insertId;
}

// 导入单个文件的数据
async function importFile(connection, filePath) {
  try {
    const fileInfo = parseFileName(filePath);
    const fileContent = await fs.readFile(filePath, 'utf8');
    const data = JSON.parse(fileContent);
    
    // 获取交易对ID和时间周期ID
    const pairId = await getOrCreatePairId(
      connection, 
      fileInfo.symbol, 
      fileInfo.baseAsset, 
      fileInfo.quoteAsset
    );
    const timeframeId = await getTimeframeId(connection, fileInfo.timeframe);
    
    // 准备批量插入
    const values = data.map(item => [
      pairId,
      timeframeId,
      item[0], // timestamp
      item[1], // open
      item[2], // high
      item[3], // low
      item[4], // close
      item[5], // volume (张)
      item[6] || item[5], // volume_currency (币)，如果不存在则使用volume
      item[7] || item[5], // volume_currency_quote (计价货币)，如果不存在则使用volume
      item[8] || "1"  // confirmed，如果不存在则默认为已完结
    ]);
    
    // 批量插入数据
    if (values.length > 0) {
      const query = `
        INSERT IGNORE INTO price_data 
        (pair_id, timeframe_id, timestamp, open_price, high_price, low_price, close_price, volume, volume_currency, volume_currency_quote, confirmed) 
        VALUES ?
      `;
      
      const [result] = await connection.query(query, [values]);
      console.log(`导入文件 ${path.basename(filePath)} 成功: ${result.affectedRows} 行受影响`);
    }
    
    return true;
  } catch (error) {
    console.error(`导入文件 ${filePath} 失败:`, error);
    return false;
  }
}

// 主函数
async function importAllData() {
  const connection = await mysql.createConnection(dbConfig);
  let importedCount = 0;
  let failedCount = 0;
  
  try {
    // 获取data目录下的所有文件
    const dataDir = path.join(__dirname, 'data');
    const files = await fs.readdir(dataDir);
    const jsonFiles = files.filter(file => file.endsWith('.json'));
    
    console.log(`找到 ${jsonFiles.length} 个JSON文件`);
    
    // 逐个导入文件
    for (let i = 0; i < jsonFiles.length; i++) {
      const filePath = path.join(dataDir, jsonFiles[i]);
      const success = await importFile(connection, filePath);
      
      if (success) {
        importedCount++;
      } else {
        failedCount++;
      }
      
      // 每导入10个文件输出一次进度
      if ((i + 1) % 10 === 0 || i === jsonFiles.length - 1) {
        console.log(`进度: ${i + 1}/${jsonFiles.length} 文件处理完成`);
      }
    }
    
  } catch (error) {
    console.error('导入数据时出错:', error);
  } finally {
    await connection.end();
    console.log('数据库连接已关闭');
    console.log(`导入完成: ${importedCount} 个文件成功, ${failedCount} 个文件失败`);
  }
}

// 执行导入
importAllData();