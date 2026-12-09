# 童装检验与放行台

本地模拟的成衣质量和仓储记录。所有物料、批号、检验项目、实验室、测量和阈值均为合成示例，不能用作实际国标合规判断。本工具不连接实验室或真实仓库。

- Node.js 22.23.4，锁定 Rollup 3.29.5、Playwright Core 1.56.0。
- `npm start`：在 http://127.0.0.1:4173 打开批次总览。可用 `?mode=full` 打开等价整包入口。设置 `TEXTILE_SCENARIO=notice` 可直接载入“质量通告”合成场景（N-101 有两家门店交接、N-102 从未出货）。
- `npm test`：运行质量、仓储、恢复、HTTP 及质量通告业务测试。
- `npm run build`：生成两个构建、分包清单和各资源大小。
- `npm run acceptance`：启动真实 Chromium，以冷缓存、400 像素和约 640 Kib/s（80 KiB/s）模拟下行比较两条完整业务链，并追加质量通告全链；同时断言默认入口队列累计脚本传输不超过 10 KiB。
- `npm run acceptance:notice`：只运行质量通告 Chromium 核对（有交接与从未出货两组批次、部分收悉、整改再放行、去重与晚到旧版）。浏览器路径默认 /ms-playwright/chromium-1194/chrome-linux/chrome，可通过 CHROMIUM_EXECUTABLE 指定预装程序。

档案默认存入 `var/desk.json`；可用 TEXTILE_FILE 指定独立文件。一个本地服务进程负责一份档案。默认模拟角色魏工（检验）、韩工（处置）、林工（仓储）仅供本地演示。

## 办理

登记成衣批时必须提供款式所需的全部部件及物料批号。物料报告可同时用于引用该物料的不同成衣批。一个样品、一个检验项目可以有多版报告，最新版本参与当前判断；迟来的旧版归档。同版的不同内容拒收。每项报告须使用模拟目录规定的单位与方法。

全部应检项目通过后可签发放行单；主管也可明确暂扣。凭证冻结当时所用证据并可按原版本下载。新报告可能使现有放行需要复核；此时仍能查看旧凭证，库存不得再出库。当前确认必须基于操作者看到的报告集合和处置版次。

每次出库有全局不重复的交接单、交接方、数量及所依据的处置单；只能从实际剩余数量和当前放行余额中办理。物料追查同时展示使用批次、当前库存和已经发生的流向。重复办理使用相同的操作者、请求号和业务输入取得原回执。已签凭证及出库记录不随更正重写。

## 质量通告

供应商声明某一版**已用于放行**的来料报告作废并补发新版结果时，在台内签发质量通告（魏工 · 检验员）。通告按作废报告的完整引用（层级、物料批、项目、版本、报告号）唯一去重：同一作废报告的重复提交、不同流水的再次签发，以及相同物料批随后到达的晚到旧报告，都不会产生第二张通告；重复签发返回原通告号。

通告的影响核对全部来自只追加的正式档案，可核对：

- **正式处置**：哪些处置单（成衣批、版次、结果、时间、说明）冻结的证据引用了作废报告；整改合格后新签发的处置版次标注“新版依据”，不混入作废采用清单。
- **真实交接**：哪些出库交接单（交接单号、门店/交接方、数量、时间、所依据处置版）曾采用作废报告；原凭证与原出货记录始终可下载、可查。
- **两组批次**：有真实交接的批次按门店归集数量；从未出货的涉事批次单独列在仓库留存组并显示当前库存与处置状态。

通告送达门店后，由韩工 · 放行主管逐家登记**送达**与**确认收悉**（收悉说明可选）。已收悉门店保留收悉人、时间和说明；仍未响应的门店及其所涉原货物（交接单与数量）持续留在“门店响应与待处理清单”，不随仓库整改再放行而消失。仓库收到新的合格整改依据（共享物料报告一次收录即覆盖引用该物料的全部成衣批）并重新签发放行后，在库批次恢复可出库，但通告影响、收悉结果和原交接记录保持可查。通告详情可下载 TSV 核对清单。

## 公开 HTTP

- GET /api/catalog、/api/dashboard：模拟目录及总览。
- POST /api/batches：actor、request、id、style、manufactured、quantity 和 parts（role、lot、supplier）。
- GET /api/batches/G-101：检验矩阵、处置历史和库存。
- POST /api/reports：actor、request、target（material 或 garment）、lot、code、method、unit、value、revision、document、laboratory、tested、note。
- GET /api/reports?target=material&lot=CT-21&code=metals：报告历史。
- POST /api/batches/G-101/decision：actor、request、expectedVersion、fingerprint、outcome（released 或 held）、note。
- GET /api/batches/G-101/certificate?version=1；加 download=1 可下载原凭证。/compare?before=1&after=2 比较新旧。
- GET /api/batches/G-101/stock；POST /api/batches/G-101/ship 提交 actor、request、reference、destination、quantity、expectedRemaining、decision、fingerprint。
- GET /api/trace/CT-21；/api/trace/CT-21/export 下载同一追查范围。
- GET /api/notices：通告列表（含待响应门店与件数汇总）；GET /api/notices/QN-001：通告依据与影响核对（处置、交接、门店收悉、两组批次、待处理清单）；GET /api/notices/QN-001/export 下载 TSV 核对清单。
- POST /api/notices：actor（wei）、request、reason、voided（target、lot、code、revision、document）与 replacement（同 /api/reports 的报告字段）；首次返回 outcome=created，同一作废引用重复办理返回 outcome=existing 与原通告。
- POST /api/notices/QN-001/deliver 与 /api/notices/QN-001/ack：actor（han）、request、destination（须在影响交接方清单内）、note；ack 后该门店移出待响应，但记录保留。

数量均为件，日期使用 YYYY-MM-DD。错误回复提供 code、message 和可选 detail。
