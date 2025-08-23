import akshare as ak
import json

def get_stock_data_and_save(symbol, start_date, end_date):
    """
    获取单只股票数据并保存为JSON文件
    
    参数:
    symbol: 股票代码
    start_date: 开始日期 (格式: "YYYYMMDD")
    end_date: 结束日期 (格式: "YYYYMMDD")
    """
    # 定义文件名
    file_name = symbol + "_" + end_date + ".json"
    
    # 获取股票历史数据
    stock_zh_a_hist_df = ak.stock_zh_a_hist(symbol=symbol, period="daily", start_date=start_date, end_date=end_date, adjust="qfq")
    print(stock_zh_a_hist_df)
    
    # 将DataFrame转换为JSON格式并保存
    stock_data_json = stock_zh_a_hist_df.to_json(orient='records', date_format='iso', force_ascii=False)
    with open(file_name, 'w', encoding='utf-8') as f:
        json.dump(json.loads(stock_data_json), f, ensure_ascii=False, indent=2)
    
    print("数据已保存到 " + file_name + " 文件")
    return file_name

def get_all_stock_info_and_save():
    """
    获取所有股票名称和代码并保存为JSON文件
    """
    # 获取所有股票名称和代码
    stock_info_a_code_name_df = ak.stock_info_a_code_name()
    print(stock_info_a_code_name_df)
    
    # 保存到json文件中
    stock_info_a_code_name_json = stock_info_a_code_name_df.to_json(orient='records', date_format='iso', force_ascii=False)
    with open('stock_info_a_code_name.json', 'w', encoding='utf-8') as f:
        json.dump(json.loads(stock_info_a_code_name_json), f, ensure_ascii=False, indent=2)
    
    print("数据已保存到 stock_info_a_code_name.json 文件")
    return 'stock_info_a_code_name.json'

# 获取沪市主板股票
def get_sh_main_board_stocks():
    df_sh = ak.stock_info_sh_name_code("主板A股")
    # 将df_sh转为json数据,写入json文件
    df_sh_json = df_sh.to_json(orient='records', date_format='iso', force_ascii=False)
    with open('sh_main_board_stocks.json', 'w', encoding='utf-8') as f:
        json.dump(json.loads(df_sh_json), f, ensure_ascii=False, indent=2)
    print("数据已保存到 sh_main_board_stocks.json 文件")

# 获取深市主板股票
def get_sz_main_board_stocks():
    df_sz = ak.stock_info_sz_name_code("A股列表")
    # 将df_sz转为json数据
    df_sh_json = df_sz.to_json(orient='records', date_format='iso', force_ascii=False)
    # 将数据写入json文件
    with open('sz_main_board_stocks.json', 'w', encoding='utf-8') as f:
        json.dump(json.loads(df_sh_json), f, ensure_ascii=False, indent=2)
    print("数据已保存到 sz_main_board_stocks.json 文件")


# 合并数据
def merge_main_board_stocks():
    get_sh_main_board_stocks()
    get_sz_main_board_stocks()

# 从sh_main_board_stocks.json中读取全部的证券简称和证券代码，只保留代码和简称字段
def read_sh_main_board_stocks_and_save_code_name():
    with open('sh_main_board_stocks.json', 'r', encoding='utf-8') as f:
        data = json.load(f)
    code_name_list = []
    for item in data:
        code_name_list.append({"code": item["证券代码"], "name": item["证券简称"]})
    # 将数据返回
    return code_name_list
    

# 从sz_main_board_stocks.json中读取全部的证券简称和证券代码
def read_sz_main_board_stocks_and_save_code_name():
    with open('sz_main_board_stocks.json', 'r', encoding='utf-8') as f:
        data = json.load(f)
    code_name_list = []
    for item in data:
        # 只需要板块属性为主板的数据
        if item["板块"] == "主板":
            code_name_list.append({"code": item["A股代码"], "name": item["A股简称"]})
    # 将数据返回
    return code_name_list

# 获取全部主板股票数据
def get_all_main_board_stocks_data():
    # 获取沪市主板股票
    sh_main_board_stocks = read_sh_main_board_stocks_and_save_code_name()
    
    # 获取深市主板股票
    sz_main_board_stocks = read_sz_main_board_stocks_and_save_code_name()
    
    # 合并数据
    all_main_board_stocks = sh_main_board_stocks + sz_main_board_stocks

    # 将数据写入json文件
    with open('all_main_board_stocks.json', 'w', encoding='utf-8') as f:
        json.dump(all_main_board_stocks, f, ensure_ascii=False, indent=2)

    print("数据已保存到 all_main_board_stocks.json 文件")

    return all_main_board_stocks

# 使用示例
if __name__ == "__main__":
    # 获取单只股票数据
    # symbol = "000001"
    # start_date = "20040101"
    # end_date = "20250822"
    # get_stock_data_and_save(symbol, start_date, end_date)
    
    # 获取所有股票信息
    # get_all_stock_info_and_save()

    # 获取所有主板股票信息
    # merge_main_board_stocks()

    # 总结主板股票名称和代码
    get_all_main_board_stocks_data()

