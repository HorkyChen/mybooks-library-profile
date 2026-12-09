# 书库画像 (library_profile)

MyBooks / Talebook 外部工具。在书库后台里点一下，直接看到整库统计画像：规模、评分分布、质量分层、标签与作者排行、入库趋势。
顶部「画像速读」用当前数据自动生成结论，数字随数据变化。

- 版本：1.2.1
- 作者：AOC
- 适用：MyBooks v4.7.0 及以上（`core_api_version` = 1.5.0）
- 数据来源：Calibre 原生库 + 阅读记录表，只读计算，不写库、不改库；结果在服务端缓存 10 秒

## 一、前置条件

| 项 | 要求 |
|---|---|
| MyBooks 版本 | v4.7.0+，最好 v4.8.0（本工具在 v4.8.0 上开发验证） |
| 工具箱 | 后台「系统设置」中工具箱为**开启**状态 |
| 开发模式 | `ENABLE_TOOLBOX_DEV_MODE` 为真（仅上传安装方式需要） |
| 容器名 | 下文以 `books-talebook-1` 为例，请替换为你的实际容器名 |

查容器名与挂载路径：

```bash
docker ps --format '{{.Names}}'
docker inspect <容器名> --format '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{"\n"}}{{end}}'
```

记下映射到 `/data` 的宿主目录，下文写作 `<BOOKS_DIR>`（例如 `/vol2/appdata/books/books`）。

## 二、安装

### 方式 A：后台上传（界面流程，未逐项验证）

后台 → 系统管理 → 工具箱 → 开发者模式 → 上传 `library_profile-v1.2.1.zip` → **重启容器**。

安装器行为：解压 → 校验 manifest 必填字段与 zip 结构 → 检查 `frontend/index.html` 存在 → 复制到 `tools/library_profile/` → 写 `installed_tools` 记录。

### 方式 B：手工落盘（已验证，推荐）

```bash
# 1) 解压到宿主目录
unzip library_profile-v1.2.1.zip -d /tmp/lp
sudo mkdir -p <BOOKS_DIR>/books/tools/library_profile/backend
sudo mkdir -p <BOOKS_DIR>/books/tools/library_profile/frontend
sudo cp /tmp/lp/manifest.json <BOOKS_DIR>/books/tools/library_profile/
sudo cp /tmp/lp/README.md     <BOOKS_DIR>/books/tools/library_profile/
sudo cp /tmp/lp/backend/library_profile.py      <BOOKS_DIR>/books/tools/library_profile/backend/
sudo cp /tmp/lp/frontend/index.html             <BOOKS_DIR>/books/tools/library_profile/frontend/

# 2) 修属主与权限（属主必须是 1000:1000，否则容器内读不到）
sudo chown -R 1000:1000 <BOOKS_DIR>/books/tools/library_profile
sudo chmod 755 -R <BOOKS_DIR>/books/tools/library_profile
sudo chmod 644 <BOOKS_DIR>/books/tools/library_profile/manifest.json \
               <BOOKS_DIR>/books/tools/library_profile/README.md \
               <BOOKS_DIR>/books/tools/library_profile/backend/library_profile.py \
               <BOOKS_DIR>/books/tools/library_profile/frontend/index.html

# 3) 写安装记录（在容器内执行）
sudo docker exec <容器名> python3 -c "
import sqlite3, datetime
c=sqlite3.connect('/data/books/calibre-webserver.db', timeout=20)
now=datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S.%f')
c.execute('insert or replace into installed_tools '
          '(tool_id,type,installed_revision,source,enabled,install_time,update_time,installed_by) '
          'values (?,?,?,?,?,?,?,?)',
          ('library_profile','tool','1.2.1','dev',1,now,now,None))
c.commit()
print(c.execute(\"select * from installed_tools where tool_id='library_profile'\").fetchone())
"

# 4) 重启容器
sudo docker restart <容器名>
```

注意 `/data/books` 与 `/data` 是两层：挂载时 `<BOOKS_DIR>` → `/data`，而工具目录和数据库都在 `/data/books/` 下。**第 1 步里的 `books/tools` 不要漏掉中间的 `books`。**

### 安装后必须重启

工具的 `load_all()` 只在进程启动时执行一次。**上传或落盘后不重启，工具箱里不会出现这张卡片。**

## 三、验证

```bash
# 1) 加载日志：应出现带 library_profile 的一行
sudo docker logs --tail 200 <容器名> 2>&1 | grep -i toolbox

# 2) 前端页面：应返回 200 + HTML 字节数
curl -s -o /dev/null -w "%{http_code} %{size_download}\n" \
  http://<你的地址>/get/tool/library_profile/index.html

# 3) 接口鉴权：未登录应返回 user.need_login（返回 404 说明路由没挂上）
curl -s http://<你的地址>/api/toolbox/tool/library_profile/stats
```

三项通过后，登录后台 → 工具箱，点卡片进入。

## 四、卸载

```bash
sudo rm -rf <BOOKS_DIR>/books/tools/library_profile
sudo docker exec <容器名> python3 -c "
import sqlite3
c=sqlite3.connect('/data/books/calibre-webserver.db', timeout=20)
c.execute(\"delete from installed_tools where tool_id='library_profile'\")
c.commit()
"
sudo docker restart <容器名>
```

本工具不使用 `/data/toolbox/library_profile/` 数据目录，无需清理。

## 五、已知坑（二次开发时注意）

1. **`entry_backend` 不带 `backend.` 前缀**。正确写法 `"library_profile.LibraryProfile"`；官方在线文档示例写的是 `"backend.my_tool.MyTool"`，照抄会加载失败。`api_routes` 里的 `handler` 同理。
2. **前端真实路径是 `/get/tool/{tool_id}/index.html`**，不是 `/api/toolbox/tool/{id}/...`。
3. **Calibre 返回的字典混着整数 key**（自定义列编号），`sorted(d.keys())` 会抛 `TypeError`，需按 `isinstance(k, str)` 过滤。
4. **未评分时 `rating` 是 `None` 不是 `0`**，聚合前用 `int(x or 0)`。
5. **性能**：不要用 `get_data_as_dict` 拉全量完整元数据（逐本构造 formats/路径，且不命中行缓存）。统计改用 `get_field_map` 只取评分、标签、作者、简介，书名只对最终展示的几十本再取；重活通过 `run_calibre_read_async` 放到 calibre 线程池，结果按 10 秒 TTL 缓存，并在未命中时串行化，避免多个页面同时触发全量扫描。

## 六、接口

`GET /api/toolbox/tool/library_profile/stats`

返回 JSON：总量、评分分布、质量分层、标签 Top、作者 Top、入库趋势、去重统计等字段。需登录态。

除统计字段外，另带 4 个元信息字段，用于在页面上如实标注数据来源：

| 字段 | 类型 | 含义 |
|---|---|---|
| `cached` | bool | `true` = 本次命中服务端缓存，`false` = 本次现算 |
| `compute_ms` | int | 本次统计耗时（毫秒）。命中缓存时为写入缓存那次计算的耗时 |
| `cache_age` | float | 缓存已存在多少秒，现算时为 0 |
| `cache_ttl` | int | 缓存有效期（秒），当前 10 |

并发说明：缓存未命中时计算过程加互斥锁，多个页面同时打开只做一次全量扫描，其余请求等它写缓存后复用。

## 七、目录结构

```
library_profile/
├── manifest.json                 # 工具元数据与路由声明
├── README.md                     # 本文件
├── backend/
│   └── library_profile.py        # BaseTool 入口 + StatsHandler 接口
└── frontend/
    ├── index.html                # 页面结构，fetch 上述接口渲染
    ├── app.css                   # 页面样式
    └── app.js                    # 渲染逻辑
```

## 八、许可

随 MyBooks 外部工具机制分发，可自由修改自用。二次分发请保留作者署名。

## 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| 1.2.1 | 2026-12-09 | 修复「单档最集中」在并列时的措辞：8 分与 7 分各 216 本时原写法只报 8 分，现改为「并列最多（各 216 本）」，三档以上并列单列列出 |
| 1.2.0 | 2026-12-09 | 后端：统计移出 IOLoop（`run_calibre_read_async`），改用 `get_field_map` 单字段批量读取；缓存 TTL 60→10 秒，未命中时加锁串行，避免并发重复全量扫描；接口回传 `cached`/`compute_ms`/`cache_age`/`cache_ttl`。前端：拆分 `app.css`/`app.js`；去掉指数逼近的假进度百分比，改为不确定进度条 + 真实已等待秒数；页头如实标注「本次计算 / 缓存 N 秒前」与耗时；骨架屏延迟 140ms 出现，避免快速返回时闪烁；高产作者改为 Top 20 并排除佚名 |
| 1.1.0 | 2026-12-09 | 新增顶部「画像速读」（数据驱动生成结论）；页面改骨架屏加载，不再整页空白；趋势图横轴标签倾斜 34° 防重叠；分段表限高 268px 内部滚动；代表作限 12 条；后端分段改一次分桶，去掉「段数 × 全库」的重复遍历 |
| 1.0.0 | 2026-12-08 | 首个版本：规模、评分分布、质量分层、标签/作者排行、入库趋势 |
