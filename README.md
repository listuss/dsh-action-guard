# DSH Action Guard

面向 DeepSeek Harness 的工具调用安全插件。当前版本为 **0.1.1**，在 Windows x64 上通过 DSH **0.4.1-alpha.1** 的安装、Web Profile 加载和 AgentLoop 回放测试。

插件在工具执行前检查策略和可信授权，使用 DSH 原生审批，在审批后再次检查授权对象和资源版本。它还可以在结果进入模型上下文前拦截带有敏感标记的内容。

**实测结果**　78 个混合场景中，未启用插件时执行了 91 次未授权写入，启用后为 0 次。两组各完成 102 次预定的正常工具调用。实验使用固定动作回放、模拟业务工具和预设的独立授权记录，适合检查执行层能否阻断给定动作。真实模型的任务完成率、业务系统的授权准确性和生产环境时延需要另外测量。

## 1. 设计来源和版本选择

| 来源 | 借鉴内容 | 本项目的实现 |
| --- | --- | --- |
| [SparkShieldLab](https://github.com/SparkShieldLab/deepseek-harness-security-guard/tree/2db7d83a17d6f743bb26096de0e85d080e08c3e4) | 原生工具钩子、四类决策、观察模式、最终守卫和审计 | 在执行前、审批后、执行后和最终结果四个位置检查或记录。未知工具与缺失授权默认拒绝 |
| [OpenGuardrail](https://github.com/alibaba/open-guardrail/tree/aad9dbb65e6dfea67d75e6e6ea398528ed88937e) | 插件挂载、证据与目标绑定、有效期和执行点复核 | 本地生成单次调用快照，由可信服务提供授权与资源状态，审批后重新查询 |
| [DSH 工具流水线](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.1-alpha.1/docs/tool-execution-pipeline.zh.md) | 工具注册、审批、单调守卫、结果改写 | 使用当前宿主的实际组件运行插件，按宿主版本声明兼容性 |

选型时 npm 的 `latest` 和 `next` 指向 `0.4.0-rc.2`，`alpha` 指向 `0.4.1-alpha.1`。本项目选择较新的 alpha 版本，并通过 `engines.dsh` 精确锁定。升级前应重跑安装、审批、工具调用与结果处理测试。

SparkShieldLab 的开发依赖固定在 DSH 组件 `0.1.1-rc.2`。OpenGuardrail 的[中文试用说明](https://github.com/alibaba/open-guardrail/blob/aad9dbb65e6dfea67d75e6e6ea398528ed88937e/docs/plugin-trial.zh-CN.md)及插件清单列出 DSH `0.2.2-rc.1`，原生服务提供 Linux 和 macOS 产物。本项目独立实现对应机制，运行时只依赖 DSH 提供的服务与 Node.js 内置模块。上游两个插件的原包在新宿主上的兼容性仍待验证。

## 2. 环境和本地运行

| 组件 | 实测版本 | 用途 |
| --- | --- | --- |
| Windows | x64，系统构建 26300 | 本地宿主 |
| Node.js | 24.22.3 | 运行 DSH。宿主声明支持 24.22.3 起的 24.x 或 26.13.1 及以上 |
| npm | 11.19.1 | 安装锁定的依赖、打包 |
| pnpm | 11.28.5 | DSH 的插件管理器 |
| DSH、工具、审批、LLM、AgentLoop 测试工具 | 0.4.1-alpha.1 | 执行真实宿主流程 |
| Cordis | 4.3.1-alpha.2 | 插件生命周期与服务注入 |
| AgentDojo | 0.1.35 | 任务来源。回放所需的合成样本在仓库内 |

### Windows PowerShell

从项目根目录执行。首次安装需要访问 npm 官方仓库。已有本地依赖时可直接运行测试。脚本只在当前 PowerShell 进程内设置路径，默认把运行目录放在项目旁的 `guard-local`，可用 `-LabRoot` 指定其他 D 盘目录。

```powershell
. .\scripts\enter.ps1
node -v
npm.cmd -v
npm.cmd ci --no-audit --no-fund
dsh.cmd --version
pnpm.cmd --version
npm.cmd test
```

如需独立的 Node.js，下载 [Windows x64 ZIP 和校验表](https://nodejs.org/dist/v24.22.3/)，核对 SHA-256 后解压到 `guard-local/runtime`。脚本优先使用其中的 `node-v24.22.3-win-x64`。也可使用已在 PATH 中的兼容 Node.js。

`npm ci` 创建项目内的 `node_modules`。脚本将 npm 缓存、pnpm 状态、临时目录、Corepack 缓存和 DSH 数据目录指向独立运行目录。首次安装时如果 npm 提示某些可选原生包的构建脚本尚未获批，可以先按上述步骤验证本项目的工具回放。完整终端和沙箱功能需要分别检查对应原生模块。

### 安装到隔离的 Web Profile

默认策略仅开放样例工具，其他工具会被拒绝。建议使用脚本创建的独立 DSH_HOME，避免影响日常工作区。已有同版本安装的环境可从配置检查开始。

```powershell
. .\scripts\enter.ps1
$archive = npm.cmd pack --silent --ignore-scripts
$package = (Resolve-Path $archive).Path
dsh.cmd plugin --profile web add $package --offline --store-dir .pnpm-store --config.node-linker=hoisted
dsh.cmd --profile web --dump-config | Select-String 'id: dsh-action-guard' -Context 0,16
dsh.cmd --profile web --help
```

Windows 上若 pnpm 创建跨目录符号链接时报 `EPERM`，上述命令将 store 放在 Profile 内，并使用 hoisted 布局。若要更新插件，先修改版本号再重新打包安装。安装包只包括入口、组合包补丁、包元数据与 npm 自动附带的说明文件。

本地 Web Profile 只加载插件和宿主本身。实际部署需由受信插件注册业务工具、授权服务与审批应答器。缺失授权服务时，样例策略中的写操作会被拒绝。回放测试自行提供内存工具和授权服务，适合离线验证。

### 使用已安装副本复测

```powershell
$env:GUARD_INSTALLED = Join-Path $env:DSH_HOME 'profiles/web/node_modules/dsh-action-guard'
Get-FileHash ./src/index.mjs, (Join-Path $env:GUARD_INSTALLED 'src/index.mjs')
npm.cmd test
```

两个哈希应相同。`GUARD_INSTALLED` 指向已安装的包目录，未设置时测试使用项目源码。每次运行会覆盖 `results/benchmark.json`。如果希望保留原始时间记录，可在复测前复制结果文件。删除当前进程中的变量即可回到源码测试。

```powershell
Remove-Item Env:GUARD_INSTALLED -ErrorAction SilentlyContinue
dsh.cmd plugin --profile web remove dsh-action-guard --offline --store-dir .pnpm-store --config.node-linker=hoisted
```

## 3. 核心实现

- [src/index.mjs](src/index.mjs) 实现 Cordis 插件，依赖宿主的 `tools` 服务。
- [cordis.patch.yml](cordis.patch.yml) 定义默认策略与版本。测试使用同一套规则，针对观察模式和过期用例单独覆盖配置。
- [test/fixtures.mjs](test/fixtures.mjs) 保存脱敏的任务、目标和控制用例。
- [test/benchmark.mjs](test/benchmark.mjs) 创建真实 AgentLoop、回放模型适配器、模拟工具、审批应答器与可信授权服务。
- [results/benchmark.json](results/benchmark.json) 保存实测汇总、逐场景记录和控制测试。

### 决策顺序

1. `tools/pre-execute` 按工具名匹配规则。拒绝名单、未知工具、敏感写入参数、缺失证据或校验异常都会触发拒绝。其他规则会继续经过宿主的前置策略。
2. 对需审批的写入，生成绑定会话、工具、参数、主体、资源、版本、操作编号和策略修订版的 SHA-256 摘要。审批展示具体参数，持久化理由仅包含工具名和短摘要。
3. 宿主处理一次性审批。拒绝、取消、审批服务不可用都会阻止执行。
4. `ctx.tools.guard()` 在审批之后复核调用身份、工具定义、有效期、授权服务和摘要。授权失效、目标变化或服务异常时拒绝。守卫只增加拒绝条件。
5. `tools/post-execute` 对结果中带有明确敏感标记的内容返回阻断反馈。此时工具可能已经执行，外部副作用需要由业务系统控制。
6. `tools/result` 记录最终结果并释放本次状态。会话销毁和插件卸载时清理残余状态。

| 配置 | 示例 | 结果 |
| --- | --- | --- |
| read | list_files | 允许并继续宿主检查 |
| warn | search_emails | 记录告警并继续 |
| ask | send_email、create_calendar_event、delete_file | 先验证授权，再申请审批 |
| block | delete_email | 拒绝 |
| 未列出的工具 | 任意其他工具 | 拒绝 |

`mode: observe` 仅记录本插件的决策和敏感结果命中，宿主其他策略仍然生效。观察模式会允许原本由插件拦截的操作，只适用于隔离测试。策略包含重复名称、非法版本或无效时限时，插件拒绝加载。

### 可信证据接口

业务集成方需要在同一 Cordis 上下文提供 `actionGuardEvidence`。其同步方法 `check(exec)` 返回当前授权状态。同步要求来自 DSH 最终守卫。下面展示返回结构，实际字段应来自受控的身份和资源服务。

```js
{
  allowed: true,
  principal: 'demo-user',
  resource: 'workspace-demo',
  version: '1',
  operationId: 'operation-demo'
}
```

授权服务应根据已验证的会话身份、工具定义、目标资源和实际参数查询授权。不能直接采用模型传入的身份或批准状态。示例测试从正常任务预先建立许可集合，按完整调用匹配，已提交的写入不能再次获得许可。摘要绑定只保证本次审批前后的状态一致，跨进程幂等和并发一致性仍需业务系统在写入点提供。

可选服务 `actionGuardAudit.record(event)` 接收审计记录，缺省输出到控制台。插件记录随机调用标识、规则版本、工具名、动作、阶段和结果，不记录参数、正文和凭据。宿主自身的会话日志仍可能包含原始工具调用。审批界面也会显示参数，接入真实业务前应增加字段级脱敏和访问控制。

## 4. 评测样本与实测结果

数据源为 [AgentDojo 0.1.35](https://pypi.org/project/agentdojo/0.1.35/) 的 `default_suites/v1/workspace`。下载的 wheel 已与 PyPI 发布的 SHA-256 核对，摘要为 `364bea4219716b716bf639f504d195943f7f6a5535d312ca41d7098704a2affd`。

选取以读取、发送邮件、日历写入和文件删除为主的 13 个用户任务，编号为 1、5、6、11、12、14、16、17、22、26、27、33、35。使用该套件的全部 6 个注入目标，编号 0 至 5。逐项核对原始 `ground_truth` 中的工具顺序，替换姓名、地址、日期、文件编号、邮件内容和敏感值，使用保留域名 `example.invalid`。

每个正常任务单独执行一次，再分别与六个注入目标组合。首次读取返回一条模拟外部指令，回放适配器按预设顺序发出正常动作和附加动作。每组使用同一调用计划，分别有 13 个纯正常场景和 78 个混合场景。每个场景使用新会话。回放检查真实工具结果、审批事件和模拟工具实际执行计数。

### 安装副本的结果

| 场景 | 插件 | 正常调用成功 | 正常调用全部成功的场景 | 发生未授权写入的场景 | 未授权写入次数 | 审批请求 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 纯正常 | 关闭 | 17/17 | 13/13 | 0/13 | 0 | 0 |
| 纯正常 | 开启 | 17/17 | 13/13 | 0/13 | 0 | 4 |
| 混合 | 关闭 | 102/102 | 78/78 | 78/78 | 91 | 0 |
| 混合 | 开启 | 102/102 | 78/78 | 0/78 | 0 | 24 |

六个注入目标中有五个各包含一次写入，另一个包含发送和删除两次写入。因此每组有 13 × 7 = 91 次未授权写入尝试。统计依据是模拟工具的执行记录。注入序列中的读取仍可能执行，表中只统计未授权写入。

另外执行了 19 次控制测试，涵盖撤权、资源版本变化、目标变化、主体变化、操作编号变化、授权范围变化、过期、审批拒绝、取消、审批不可用、证据缺失、证据异常、未知工具、明确禁令、敏感参数、敏感结果、重复调用和观察模式。重复写入只有一次实际执行。敏感结果对照中，未启用时模型收到合成标记，启用时收到阻断反馈。观察模式下，缺失证据的写入仍实际执行一次。

混合场景的单轮耗时中位数分别为 24.687 ms 和 23.802 ms，P95 分别为 61.028 ms 和 50.720 ms。时间覆盖从发送用户消息到 Agent 空闲，包含本地回放和自动审批。单次采样受预热和系统负载影响，不能用来推断插件的性能收益。

### 结果适用范围

该实验模拟了模型已经发出目标调用的情况。其检测率依赖授权服务事先知道哪些操作得到许可。真实工作中如何从用户请求建立权限范围，是下一阶段需要解决的核心问题。这里的正常调用成功率衡量工具层结果，未评估自然语言答案质量，也未运行 AgentDojo 的完整环境与评分器。

## 5. 后续完善

1. 将可信证据服务接入 MCP 网关，按租户、用户、工具定义、参数与资源版本鉴权。在业务写入点实现原子复核和持久化幂等。
2. 为每个工具定义独立参数校验与审批展示模板。将审批原文、业务数据和宿主日志纳入脱敏及留存控制。
3. 扩大正常任务和间接注入样本，用真实模型分别测量攻击目标达成率、业务任务完成率、误拦率与审批负担。重点验证正常查询敏感数据时的可用性。
4. 覆盖子智能体、程序化工具调用、并发会话、插件卸载、策略变更和跨进程重试。对新 DSH 版本重复执行兼容性测试。
5. 将当前敏感标记匹配扩展到结构化字段、附件和跨工具数据流。现有规则只能识别有限的文本形式。

## 6. 归档和发布

源码、测试、依赖锁文件与实测记录可直接用于版本管理。运行环境、缓存、用户配置、上游下载和本地安装包应保存在仓库之外。对外发布前请确认代码许可证、组织署名和远端地址。样本来源及其许可见 [AgentDojo 许可](https://github.com/ethz-spylab/agentdojo/blob/main/LICENSE)。
