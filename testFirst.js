const axios = require('axios');
const fs = require('fs');
const {HttpsProxyAgent} = require('https-proxy-agent');

// 欧易 API 请求的基地址 - 尝试使用备用域名
const base_url = "https://www.okx.com/api/v5/market/history-candles";

// 设置代理地址
const proxyUrl = 'http://127.0.0.1:7890';
const agent = new HttpsProxyAgent(proxyUrl);
const instance = axios.create({
  httpsAgent: agent,
  httpAgent: agent,
});


// 获取交易产品历史 K 线数据的函数
async function fetchOKXHistoryCandles(instrumentId, startTime, endTime, granularity, limit = 300) {
    // const allData = [];
    let currentEndTime = endTime;
    let totalRequests = 0;

    while (currentEndTime > startTime) {
        const url = `${base_url}?instId=${instrumentId}&bar=${granularity}&after=${currentEndTime}&limit=${limit}`;
        console.log(url, `${instrumentId}_${granularity}-${currentEndTime}-${limit}.json`)
        try {
            const response = await instance.get(url);
            const data = response.data;

            if (data.code === '0') {
                const candles = data.data;
                // allData.push(...candles);

                // 更新 currentEndTime，准备下次请求
                if (candles.length > 0) {
                    currentEndTime = parseInt(candles[candles.length - 1][0]); // 使用最新获取的K线时间戳
                } else {
                    break; // 没有更多数据
                }

                // 打印进度信息
                totalRequests++;
                console.log(`Completed ${totalRequests} requests.`);
                // 写入文件中 文件名位instrumentId_granularity-currentEndTime-limit.json
                fs.writeFileSync(`./data/${instrumentId}_${granularity}-${currentEndTime}-${limit}.json`, JSON.stringify(candles));

            } else {
                console.error(`Error fetching data: ${data.msg}`);
            }
        } catch (error) {
            console.error(`Request error: ${error.message}`);
        }

        // 限制请求频率，避免被封禁
        await new Promise(resolve => setTimeout(resolve, 100));
    }

    // return allData;
    return [];
}

// 示例用法：获取 BTC-USDT 从 2018-01-01 到 2025-08-01 的 1 小时 K 线数据
const instrumentId = "BTC-USDT";
// const instrumentId = "ETH-USDT";
// const instrumentId = "SOL-USDT";
// const instrumentId = "BNB-USDT";
// const instrumentId = "DOGE-USDT";
// const instrumentId = "LINK-USDT";
const startTime = new Date('2018-01-01').getTime(); // 开始时间戳（毫秒）
const endTime = new Date('2025-08-01').getTime(); // 结束时间戳（毫秒）
// const granularity = "1D"; // K 线周期，1天
const granularity = "1H"; // K 线周期，1小时
const limit = 300; // 每次请求的最大数据量
console.log(`Fetching ${instrumentId} ${startTime}-${endTime} ${granularity} data...`);
fetchOKXHistoryCandles(instrumentId, startTime, endTime, granularity, limit)
    .then(data => {
        if (data) {
            console.log(`Total data points fetched: ${data.length}`);
            // 可将数据保存到文件或数据库中，此处仅打印到控制台
        } else {
            console.log("Failed to fetch data.");
        }
    });