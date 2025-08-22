# 加密货币数据导入工具

这个工具用于将JSON格式的加密货币价格数据导入到MySQL数据库中。

## 数据库结构

该工具创建了以下表结构：

1. **trading_pairs** - 存储交易对信息
   - id: 自增主键
   - symbol: 交易对符号 (如 "BTC-USDT")
   - base_asset: 基础资产 (如 "BTC")
   - quote_asset: 报价资产 (如 "USDT")
   - created_at: 记录创建时间

2. **timeframes** - 存储时间周期信息
   - id: 自增主键
   - name: 时间周期名称 (如 "1H", "1D")
   - description: 时间周期描述
   - created_at: 记录创建时间

3. **price_data** - 存储价格数据
   - id: 自增主键
   - pair_id: 交易对ID
   - timeframe_id: 时间周期ID
   - timestamp: 数据时间戳
   - open_price: 开盘价
   - high_price: 最高价
   - low_price: 最低价
   - close_price: 收盘价
   - volume: 交易量 (以张为单位)
   - volume_currency: 交易量 (以币为单位)
   - volume_currency_quote: 交易量 (以计价货币为单位)
   - confirmed: K线状态 (0: 未完结, 1: 已完结)
   - created_at: 记录创建时间

## 安装

1. 确保已安装Node.js和MySQL
2. 克隆此仓库
3. 安装依赖：
   ```
   npm install
   ```
4. 修改数据库配置：
   在 `db_setup.js` 和 `import_data.js` 文件中，更新MySQL连接配置（主机、用户名、密码等）

## 使用方法

1. 设置数据库和表结构：
   ```
   npm run setup
   ```

2. 导入数据：
   ```
   npm run import
   ```

## 数据格式

数据文件应放在 `data` 目录下，文件名格式为：`{交易对}_{时间周期}-{起始时间戳}-{数据点数量}.json`

例如：`BTC-USDT_1D-1671552000000-300.json`

每个JSON文件应包含一个数组，每个数组项是一个包含以下元素的数组：
```
[ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm]
```

字段说明：
- ts: 开始时间，Unix时间戳的毫秒数格式，如 1597026383085
- o: 开盘价格
- h: 最高价格
- l: 最低价格
- c: 收盘价格
- vol: 交易量，以张为单位
  - 如果是衍生品合约，数值为合约的张数
  - 如果是币币/币币杠杆，数值为交易货币的数量
- volCcy: 交易量，以币为单位
  - 如果是衍生品合约，数值为交易货币的数量
  - 如果是币币/币币杠杆，数值为计价货币的数量
- volCcyQuote: 交易量，以计价货币为单位
  - 如 BTC-USDT和BTC-USDT-SWAP，单位均是USDT
  - BTC-USD-SWAP单位是USD
- confirm: K线状态
  - 0：K线未完结
  - 1：K线已完结