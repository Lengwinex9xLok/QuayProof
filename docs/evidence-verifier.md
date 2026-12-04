# 独立证据复算 CLI

本工具核对 Base Sepolia 上已有的三笔作业，不需要网页或钱包。金额统一为整数欧分。入口为 `scripts/verify-evidence.mjs`，独立规则模型位于 `scripts/evidence/replay.mjs`。

## 运行

Node 24，先 `npm ci`。在项目根目录运行：

```powershell
# 随仓库附带的真实链上材料，完全离线复算
npm run evidence:verify -- --bundle test/fixtures/base-sepolia.evidence.json

# 选择自己的 RPC，重新读取、验证并导出证据及逐项报告
New-Item -ItemType Directory -Force tmp | Out-Null
npm run evidence:verify -- --rpc https://sepolia.base.org --export tmp/evidence.json --report tmp/evidence-report.json

# 换一台电脑，也可直接复算导出的证据包
npm run evidence:verify -- --bundle tmp/evidence.json --report tmp/offline-report.json

# 机器可读报告；标准错误输出失败原因，进程退出码区分失败类别
npm run evidence:verify -- --bundle test/fixtures/base-sepolia.evidence.json --json
npm run test:evidence
```

`--rpc` 与 `--bundle` 二选一。RPC 由运行者明确指定，不自动更换服务商；`--timeout-ms` 设置每次 RPC 请求超时，默认 15000，范围 100–60000。RPC 需支持历史状态和 EIP-1898 的区块哈希参数。另一个可选公开端点是 `https://base-sepolia-rpc.publicnode.com`。公共服务可能限流或不可用，这时应得到退出码 4。

成功示例，作业按 checkpoint 中的 ID 顺序排列：

| 作业 ID | 月奖 | 总应付 |
|---|---:|---:|
| `0x5a003aa931bf9a990dd30bd93050369de51bfe382fcbef9316d83219a6d92774` | 3 | 15 |
| `0xd7b6122fa283390d76868a5218e58e349225e15ce4d8931bff69b55cf72089ec` | 0 | 12 |
| `0xae824076c3735143265b89376edaa3dac8c9a8d2a945c6bdc46e959eb51c7507` | 3 | 15 |

上述表格是结果示例，不是规则模型的输入。CLI 不读取原演示清单中的场景标签、车辆真假或预期奖金。

## 复算内容

1. 核对链 ID、合约、两笔交易的区块号和区块哈希。重建已签名交易的序列化字节，重算交易哈希并恢复 gas 付款方，防止只信 RPC 返回的 `hash`/`from` 字段。
2. 从真实交易 `input` 解开 Multicall3 `aggregate3`，提取各个业务结构和签名。为每个结构重建 EIP-712 domain/type/digest，检查 65 字节、low-s、v 及恢复地址。船代和码头对取消的两份签名分别核验。角色地址来自固定历史区块的只读结果，同时与 checkpoint 中预登记的地址比较。
3. 将业务调用与 `Registered`、`CancellationCoSigned`、`Settled` 日志逐项匹配，包括作业、摘要、动作、签名者、中继、日志索引、区块与交易信息。登记序号必须连续，从 1 重放到 33；全区间独立查询的合约日志也必须匹配两份回执。该范围查询分成最多 100 个区块一段，RPC 请求每批最多 10 项，适应公共端点限制。
4. 重建授权版本、请求、平台签认的完整请求/有效回执时间、到闸凭据、锁定和取消。锁定只使用签名中明确引用的 `evidenceId`，并检查该凭据是否在锁定前成功登记且作业/车队/版本匹配；零引用仍允许锁定与拒绝，但不获该次拒绝的资格。晚登记的凭据留在报告中，不能修改锁定快照。15 分钟使用平台签认时间之差，包含恰好 900 秒的边界，不使用交易时间或声称到闸时间代替。
5. 在固定结算区块 **61,858,605** 的哈希 `0x0976023603a5cf62af4783a6d55fc0ae70bc6c990292fc373be6efb2a5e0caf0` 上，以 `{blockHash, requireCanonical:true}` 查询部署代码、五个角色、常量、总序号，以及所有相关 `getJob`、`getRequest`、`getEvidence`、月奖和总应付。读取的 ABI 返回数据逐项与重放结果比较；金额由规则计算，随后才与链上金额核对。读取前后检查区块号对应的哈希，没有退回 `latest` 的路径。

基础费为结案 12 欧分，奖金为所有初次指派/改派均在 900 秒内且资格成立时 3 欧分，未结案应付为 0。模型覆盖本合约的无故障、共签取消路径，不实现故障扣时、出闸、月度汇总或银行转账。

## 文件与导出

### 网页证据复算

本地 `npm run dev` 或生产构建后打开 **Evidence review**。每个作业可展开查看：

- 签名中的 `evidenceId` 与冻结的 `lockedEvidence`、凭据和锁定的登记序号，以及声明到闸时间和实际登记区块时间。
- 独立规则模型与历史合约读数的奖金/应付金额对照、基础费算式、初次指派和改派的平台签认 SLA 时间。
- 每条成功登记的摘要、日志索引、区块哈希、恢复出的角色地址、完整签名字节与解码后的签名字段；取消的船代和码头签名分别展示。

初始内容来自构建时通过核验的存档材料，尚未代表用户浏览器已复算。点击 **Recompute in this browser** 后，浏览器从 `/api/evidence/package` 获取原始证据，延迟加载并执行与 CLI 相同的 `verifyBundle`。浏览器不接受下载接口提供的 `verified` 标志作为结论。签名或金额不符、缺材料、下载失败分别显示原因，并保留明确标记的存档参考。中断传输属于下载故障，完整但无效的 JSON 属于材料不符。

**Download evidence package** 下载完整原始 JSON，可用 `npm run evidence:verify -- --bundle <下载文件路径>` 在另一台机器上复算。它包含交易 calldata、回执、历史读数及来源记录，不是只有结论的报告。存档复算不访问实时 RPC；原有 **Verify on Base** 仍是单独的服务端只读 RPC 对照，不能与浏览器本地复算混为一项。

网页复用的 `schema.mjs`、`verify.mjs`、`replay.mjs` 采用浏览器可用的 JSON 导入与签名工具。Node 专用的源码摘要逻辑位于 `digest.mjs`。Vercel 上传规则保留共享核心及公开证据 fixture，逐文件排除 Node 协调脚本与测试入口，另排除钱包和本地文件。不要先排除整个 `scripts`/`test` 目录再依赖反选恢复文件：Vercel CLI 的目录遍历可能在反选前就跳过父目录，Git 的 ignore 测试不能替代真实上传后的云端构建。网页与下载测试：`npm run test:web`；生产构建：`npm run build`。

### CLI 证据文件

- `scripts/evidence/checkpoint.json`：固定链、合约、角色、作业 ID、交易 ID、区块号/哈希/时间及部署运行时代码哈希。它不包含预期奖金或现场标签。
- `scripts/evidence/abi.json`：公开接口快照，独立于本地 `out/`。测试会重新编译 Solidity 并逐条比较接口，防止 ABI 漂移；ABI 条目顺序不参与比较。
- `test/fixtures/base-sepolia.evidence.json`：从真实公共链采集的完整 RPC 材料，包含原始交易 `input` 和交易签名、回执、区块信息、范围日志、运行时代码及历史 `eth_call` 返回值。业务签名从交易解出，不来自预先生成的报告。
- `--export`：仅在复算成功后写出新证据包。包中记录采集时间、Git 基础提交和实际源码文件 SHA-256；文件摘要对应工作区字节，因此未提交修改也可被记录。Git 提交和摘要是来源说明，不构成签名的源码证明。
- `--report`：并列保留模型算出的三案金额与 `contractRead` 历史合约读数，并输出每个请求的 SLA 时间与资格、凭据的登记顺序/是否被锁定引用，以及每次业务消息、摘要、签名及恢复地址。输入、证据包和报告必须是不同路径。

RPC 入口仅允许读取方法，不读取本地钱包或环境变量中的密钥。导出不记录 RPC URL 或凭证，错误信息也不回显可能包含凭证的服务商错误正文。

## 退出码与测试

| 退出码 | 含义 |
|---:|---|
| 0 | 本次核验通过；报告中 `mode` 明确标记 online/offline |
| 1 | 参数或输出文件错误 |
| 2 | 签名、区块、交易、日志、金额或规则不符 |
| 3 | 缺少所需证据、文件、回执或历史读数 |
| 4 | RPC 请求失败、超时，或不支持所需历史查询 |

测试包含真实材料复算、签名字节/版本/锁定引用篡改、共签缺失、错误 blockHash/角色/金额/状态、900/901 秒边界、晚登记、明确引用非最新凭据、缺回执，以及可控本地 RPC 的成功、失败、超时与缺材料。测试不依赖公共 RPC；线上实测由运行者另行指定端点。

## 证据边界

**第三案应当签名核验通过并得 3 欧分。** 这只能说明预登记闸口密钥签了相应声明，且声明按规则登记。工具不判断车辆是否真的到场，也不裁决码头行为是否合理。

在线模式依赖运行者选择的 RPC 对规范链、回执和历史 `eth_call` 的报告。本工具不是共识轻客户端，也未验证回执/状态 Merkle 证明。离线模式验证证据包内部的签名、交易哈希、记录与规则一致性，并核对内置 checkpoint；它不会观察当前规范链。单一 RPC 的全套虚假一致答复不能由这些检查排除。使用者可用不同 RPC 各自重新采集核对。

checkpoint 是明确的信任锚点。离线材料中的区块哈希和 provenance 声明本身不构成链上包含证明；运行时代码哈希是对已部署实例的锚定，也不等于已证明该代码与本地 Solidity 编译产物一致。评审者仍应检查 checkpoint 来源与所运行的源码。此版本限定已知两笔交易、三笔作业，不是任意合约或任意作业的通用索引器。

实现参考：[EIP-1898 区块哈希读取](https://eips.ethereum.org/EIPS/eip-1898)、[viem EIP-712 签名恢复](https://viem.sh/docs/utilities/recoverTypedDataAddress)、[viem 交易序列化](https://viem.sh/docs/utilities/serializeTransaction)。
