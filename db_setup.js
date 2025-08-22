const mysql = require('mysql2/promise');

async function setupDatabase() {
  // 创建数据库连接
  const connection = await mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: '666666', // 请修改为你的MySQL密码
    multipleStatements: true
  });

  try {
    // 创建数据库
    await connection.query('CREATE DATABASE IF NOT EXISTS crypto_data');
    console.log('数据库创建成功或已存在');
    
    // 使用创建的数据库
    await connection.query('USE crypto_data');
    
    // 创建交易对表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS trading_pairs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        symbol VARCHAR(20) NOT NULL UNIQUE,
        base_asset VARCHAR(10) NOT NULL,
        quote_asset VARCHAR(10) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('交易对表创建成功');
    
    // 创建时间周期表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS timeframes (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(10) NOT NULL UNIQUE,
        description VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('时间周期表创建成功');
    
    // 创建价格数据表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS price_data (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        pair_id INT NOT NULL,
        timeframe_id INT NOT NULL,
        timestamp BIGINT NOT NULL,
        open_price DECIMAL(20, 8) NOT NULL,
        high_price DECIMAL(20, 8) NOT NULL,
        low_price DECIMAL(20, 8) NOT NULL,
        close_price DECIMAL(20, 8) NOT NULL,
        volume DECIMAL(30, 8) NOT NULL,
        volume_currency DECIMAL(30, 8) NOT NULL,
        volume_currency_quote DECIMAL(30, 8) NOT NULL,
        confirmed TINYINT(1) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY unique_price_data (pair_id, timeframe_id, timestamp)
      )
    `);
    console.log('价格数据表创建成功');
    
    // 插入基础时间周期数据
    await connection.query(`
      INSERT IGNORE INTO timeframes (name, description) VALUES 
      ('1H', '1小时周期'),
      ('1D', '1天周期')
    `);
    console.log('时间周期数据插入成功');
    
  } catch (error) {
    console.error('设置数据库时出错:', error);
  } finally {
    await connection.end();
    console.log('数据库连接已关闭');
  }
}

setupDatabase();