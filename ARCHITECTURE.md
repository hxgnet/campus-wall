# 校园墙整体架构与分层约定

适用仓库：hxgnet/campus-wall（鹏山）、hxgnet/szxyq（三中）。
架构版本：1.0。本文件定义后续重构边界，不代表旧页面已全部迁移完成。

## 1. 目标与原则

采用 MVVM，并补充 Use Case 与 Repository Port，让业务规则、界面状态和技术实现真正解耦。

- View：只负责布局、展示、无障碍语义和用户事件转发；不直接请求 API、不读写缓存、不计算业务规则。
- ViewModel：管理页面状态、加载/提交/分页/轮询等交互流程；只依赖 Model 暴露的用例或端口，不依赖页面组件、DOM、路由实现或具体 HTTP。
- Model：领域实体、值对象、业务规则、用例和 Repository 接口；不得依赖 React、浏览器 API、页面组件、路由或具体数据库。
- Data / Infrastructure：实现 Model 定义的 Repository 接口；封装 HTTP、Worker、缓存、本地存储、文件上传等技术细节。
- Backend：独立服务边界；HTTP 路由/控制器 -> 应用服务/领域规则 -> Repository/数据库。前端不得越过 API 契约访问数据库。

## 2. 依赖方向（唯一允许方向）

    View (pages + UI components)
            | ViewModel 的公开状态与命令
            v
    ViewModel (feature hooks / presenters)
            | 调用用例，不关心网络和存储细节
            v
    Model / Application (use cases)
            | 依赖 Repository Port（接口）
            v
    Model / Domain (entities + rules + value objects)

    Data / Infrastructure ──实现──> Model Repository Port
      - HTTP API adapter
      - cache adapter
      - local storage adapter
      - upload / media adapter

    Backend:
    HTTP routes/controllers -> application services -> domain rules
                                                 -> repository adapters -> database

禁止反向依赖：Model 不得 import View/ViewModel/Data；View 不得 import api.js、queryCache.js 或直接读写 localStorage；ViewModel 不得拼接 URL、调用 fetch 或写 SQL；Data 不得操纵 React 状态或页面 DOM。

## 3. 目标目录

前端采用按业务模块垂直切分，避免一个全局巨型目录：

    client/src/
      app/                    应用启动、路由装配、Provider、依赖注入
      view/                   页面和可复用展示组件
        pages/
        components/
      viewmodels/             页面/功能状态与交互（React hooks）
        feed/
        profile/
        wallet/
        chat/
      model/                  与框架无关的业务核心
        domain/               实体、值对象、纯业务规则
        usecases/             应用用例
        ports/                Repository / Gateway 接口契约
        contracts.js          Result / AppError 等跨模块契约
      data/                   Model 端口的具体实现
        repositories/
        datasources/
        mappers/
        cache/
      shared/                 无业务含义的基础能力
        ui/
        lib/
        constants/
      styles/
      assets/

迁移期间保留现有 pages/、components/、api.js、queryCache.js 作为兼容入口；每完成一个业务模块再迁移其文件，不做一次性大爆炸改名。

后端逐步收敛为：

    server/
      routes/                 HTTP 路由装配
      controllers/            参数解析、鉴权上下文、HTTP 状态码
      application/            用例编排
      domain/                 业务规则（钱包、好友、群组等）
      repositories/           数据访问接口与实现
      infrastructure/         DB、Supabase Storage、外部服务
      shared/                 错误、校验、日志

现有 Worker/Express 入口保留为部署适配层，不把学校配置或密钥塞入领域层。

## 4. 固定输入/输出契约

### 4.1 View -> ViewModel

View 只消费一个稳定的 ViewModel 对象：
- state：可序列化展示状态（data、loading、refreshing、error、empty、分页信息）。
- commands：用户可触发的命令（refresh、submit、loadMore、select 等）。
- derived：只读展示派生值。

View 不感知 Repository、API URL、数据库字段、缓存键和鉴权令牌。ViewModel 内部可以重构，只要公开 state/commands 不变，View 不需要修改。

### 4.2 ViewModel -> Model Use Case

用例采用明确参数对象，不使用位置参数堆叠。

    await feedUseCase.load({ category, sort, page, pageSize, mode });
    await walletUseCase.transfer({ recipientUid, amount, note, paymentCredential });

成功/失败统一使用 Result<T>：

    { ok: true, data: T, error: null, meta: {} }
    { ok: false, data: null, error: { code, message, retryable, status }, meta: {} }

ViewModel 负责把 Result 转换成 UI 状态；View 不捕获底层网络/数据库异常。

### 4.3 Model -> Repository Port

- 方法名表达业务意图，不暴露 HTTP 路径或 SQL。
- 输入使用命名参数对象。
- 输出为领域对象/DTO 或 Promise<Result<T>>。
- Repository 不返回 React state、DOM 对象或数据库连接。
- 所有学校差异通过部署配置/适配器注入，不进入通用业务规则。

### 4.4 Data -> Backend API

现有 HTTP JSON 字段和状态码视为外部 API 契约。重构期间保持兼容：
- 不擅自改字段名、响应结构、错误语义和路由。
- 不改变登录令牌、权限判断、钱包扣款/退款、交易流水、群红包税费、关系道具等业务规则。
- DTO 与领域模型通过 Mapper 转换，不让数据库列名渗透到 View。
- 写操作成功后按 Repository 负责的资源域失效缓存，不在页面内散落缓存键。

## 5. 业务模块边界

| 模块 | Model / Use Case 责任 | ViewModel 责任 | View 责任 |
|---|---|---|---|
| Auth / Account | 注册、登录、会话、身份校验规则 | 登录状态、表单流程、错误状态 | 表单与登录引导 |
| Feed / Posts | 帖子、分类、点赞/收藏/评论用例 | 筛选、分页、刷新、交互状态 | 信息流、帖子卡片 |
| Profile / Social | 资料、关注、好友、屏蔽规则 | 资料加载、编辑流程、关系状态 | 主页与资料编辑 |
| Wallet | 余额、转账、提现、账本规则 | 余额展示、支付流程状态 | 钱包界面 |
| Chat / Groups | 私信、群组、消息、红包规则 | 轮询、发送、撤回、引用状态 | 消息列表与输入框 |
| Media / Creation | 上传、媒体元数据、画布导出 | 工具选择、上传状态 | 相机、画布、编辑器 |
| Admin | 管理命令与权限规则 | 模块选择、审核流程 | 管理台 |

## 6. 学校隔离与共享

两校可以共享纯 UI、无学校规则的领域逻辑和协议定义，但必须分别注入：
- API Base URL、Worker/Pages 部署地址；
- 学校名称、校徽、品牌色、公告和学校内容；
- 币种名称、汇率/提现文案及学校专属商品；
- Supabase 项目、存储桶、数据库、密钥和后端服务。

禁止把鹏山的币种、收款码、Supabase 配置、Worker 地址、学校内容或任何密钥写入三中的共享 Model。学校配置只通过启动时注入的 SchoolConfig 提供，不允许业务模块按仓库名散布 if/else。

## 7. 当前代码盘点（基线）

目前两个仓库的前端结构高度相似，主要代码集中在：
- pages/*.jsx：页面通常同时包含 React UI、状态、请求、缓存和部分业务判断。
- components/*.jsx：展示组件与交互逻辑混合。
- api.js：集中 HTTP 请求、鉴权头、请求重试和写操作缓存失效；部分上传方法自行调用 fetch。
- queryCache.js：缓存存储、过期、订阅、失效与 React Hook 混在一起。
- AuthContext.jsx / ThemeContext.jsx：跨页面状态 Provider。
- App.jsx：路由、Provider、懒加载、版本检测和预取编排。
- server/worker.js、server/index.js：服务端入口与较多业务路由/SQL 逻辑耦合，需按业务域逐步拆分。
- client/public/_worker.js：Cloudflare Pages API/媒体代理，属于基础设施适配层，不应被页面依赖。

## 8. 重构顺序与验收门槛

采用 Strangler（渐进替换）方式，一次迁移一个垂直业务切片：

1. 架构底座：统一 Result/AppError、目录约定、依赖规则、学校配置边界。
2. 低风险模块：About / Settings / Notifications 等读多写少模块，验证 View -> ViewModel -> Use Case -> Repository。
3. Feed / Profile：迁移列表、资料和社交状态，统一 DTO Mapper 与缓存失效。
4. Chat / Groups：将轮询、发送、撤回、上传状态移出页面；保持消息顺序、已读和失败重试语义。
5. Wallet / Admin：最后迁移高风险交易与权限模块；服务端规则不迁入前端，所有资金变化仍由服务端事务完成。
6. Backend：逐个路由域提取 Controller / Application Service / Repository，保留原 API 路由作为兼容层。
7. 清理旧入口：只有所有调用迁移、构建和回归通过后，才删除旧 api/cache/页面中的重复逻辑。

每个切片必须满足：
- 页面只依赖对应 ViewModel；
- ViewModel 不依赖具体 API/浏览器存储；
- Model 可在 Node 环境独立测试；
- Repository Adapter 可替换而不改 View/ViewModel；
- 输入输出契约有 JSDoc/测试；
- 前端构建通过，关键流程回归通过；
- 两校分别构建部署成功；
- 不改变业务 API、数据库结构、权限和学校隔离。

禁止一次性全量重写、禁止仅为分层而增加无意义包装、禁止在没有回归验证时删除旧实现。
