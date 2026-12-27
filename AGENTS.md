# Grove · 引擎工作入口

本仓维护公开引擎的设计规范和 UI 验收 Skill。当前仅完成设计交接。收到明确施工任务后再按阶段执行，文档中的命令、仓库结构和测试场景均不证明已有实现。未明确且会改变产品行为的决定先询问用户，已有决定不重复询问。

## 阅读顺序

1. 先读 [01 需求基线](docs/01-product-requirements.md) → [02 架构](docs/02-system-architecture.md) → [03 仓库边界](docs/03-repository-structure.md)。
2. 获准施工后先读 [12 路线与审查索引](docs/12-implementation-roadmap.md) 和 [13 验收](docs/13-acceptance-criteria.md)。首次从 M0 开始。先固定合成输入、期望、失败断言和证据，再规划页面。D01–D18 为用户裁决，D19–D39 为授权代选。
3. 按任务查阅 [04 Markdown](docs/04-content-specification.md)、[05 批注](docs/05-annotation-system.md)、[06 组织与关联](docs/06-knowledge-organization.md)、[07 入库](docs/07-ingestion-workflow.md)、[08 界面](docs/08-ui-ux-design.md)、[09 搜索与导航](docs/09-search-and-navigation.md)、[10 数据接口](docs/10-data-and-storage.md) 和 [11 工作纪律](docs/11-agent-workflow.md)。

## 仓库职责

- 界面施工和验收使用 [ui-verification](skills/ui-verification/SKILL.md)。仅使用合成数据。不得将真实知识、批注、用户身份、设备路径或私有审查材料加入本仓。
- 资料整理、写作、审核、关联维护、批注处理、全库检查和原件归档由独立知识仓库的 AGENTS.md 和七份任务 Skill 管理。内容任务从目标知识仓库进入，按其本机入口读取本仓 docs/。不要在引擎仓复制私人内容或搜索个人数据定位规则。
- 引擎开发不依赖私有仓库。保护模拟只使用程序断言，禁止人工读取受保护样本或通过测试证据泄漏内容。

## 不可越过的边界

- 界面英文，默认库名 Library，不带个人姓名。正文只读，内容由 IDE Agent 维护。静态包无应用后端和私人数据。
- 局部导出不带出未选文章可识别信息。先列依赖，必要时另存分享副本，经用户审核实际产物后交付。输入、范围或内容变化按 02、10 重审。
- 原始资料不可修改或删除。无法安全整包移动则原地待归档，包外登记，不重复入库。正式知识归档、合并、重大纠错和大规模重构先询问。已提交内容的每次修改记 Changelog。禁止自动 Push。
- Agent Keep Out 高于所有分类和任务，禁止读取处理，包括搜索、Git 差异、日志和截图。只使用过滤入口和不暴露正文的程序快照。缺少入口时停止受影响操作。批注草稿与停放副本禁止 Agent 读取。批注衍生修改只经授权隔离处理。保护或撤回先发生则停放，已提交修改保留。
- 原型仅确定风格。E2E、过程位移检查、亲自看图、向用户分享截图都要落实。首次基准和有意改变布局时等用户确认，其余对照基准自验。未经实际验证不得报通过。
