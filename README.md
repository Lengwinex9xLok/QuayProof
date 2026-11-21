# QuayProof · 集装箱提货改派的链上授权与回执核验

FINTECH 564 · A wallet-free evidence viewer for three container pickup cases on Base Sepolia. See the [public settlement record](deployments/base-sepolia.three-cases.json) and the [process diagram](docs/container-pickup-flow.pdf).

## 当前进度

The Next.js page shows who signed each event, when the terminal locked each job, and the amounts read from the contract at block **61,858,605**. Use **Inspect signed events** for addresses and log indices, or **Verify on Base** for an independent read-only check over public RPC. No wallet, account, API key or signing keys are required to view or host the page.

| Case | Gate evidence / lock sequence | Bonus | Total payable |
|---|---|---:|---:|
| Fleet A arrived | 7 / 8 | €0.03 | €0.15 |
| Record backfilled | 31 / 17 | €0.00 | €0.12 |
| Fleet A absent, gate signed | 26 / 27 | €0.03 | €0.15 |

Run locally with Node 24, `npm ci` and `npm run dev`. Run `npm run build` for the production build. The [deployment record](docs/deployment.md) includes the contract address. Original Windows test binaries can be obtained from the [tool notes](tools/README.md).

## 本地运行合约测试

在本目录的 PowerShell 中运行：

```powershell
.\tools\forge.exe test --use .\tools\solc-0.8.30.exe --offline -vv
.\tools\forge.exe fmt --check
```

`test_ThreeJobsOneDeployment` 的 `setUp()` 只部署一次合约，测试内三个不同作业 ID 共用该实例，分别读取并断言月奖和总应付：`3 / 15`、`0 / 12`、`3 / 15`（整数欧分）。合约不会接收场景标签、车辆是否真的到场或预期奖金。所有业务动作均核验 EIP-712 角色签名，提交交易的钱包只作为中继。

`contracts/QuayProof.sol` 是本轮无故障场景的最小账本：包括船代建单、初次指派回执、货代改派、平台签认首次完整收件与有效回执收件时间、闸口凭据登记、码头锁定与接受/拒绝、船代和码头共签取消，以及按作业读取金额。锁定引用的凭据摘要和成功登记序号固定不变；补录仍可登记，但不能替换该快照。R1 原样重试返回原记录，B→C 使用新 R2 和授权版本。

本轮只实现无故障计时（不提供故障扣时接口），结案路径为未出闸时共签取消。出闸核销、故障时段核验及去重、跨作业防重复实箱建单、自然月账单汇总、银行付款、密钥治理均未实现。`monthlyBonusCents(jobId)` 表示该作业结案后可计入月账单的奖金，不执行银行支付。场内状态及车辆真到场仍依赖签名方；两把不同密钥不证明机构独立。

## 第一组验收测试

货代签 R1，请求把 A 换成 B。只有码头签名接受后 B 才获得授权。在此之前，A 仍可到闸。三案各用一个作业 ID，共用一份合约，同一拒绝理由。假设所有响应均在 15 分钟内、无阻断故障、箱仍在场内，最后船代与码头共签取消。

| 场景 | 锁定时已有的记录 | 月奖 | 含基础费的码头应收 |
| --- | --- | ---: | ---: |
| A 真到闸 | 已登记模拟闸口签名的匹配凭据，码头引用它锁定，再拒绝 R1 | €0.03 | €0.15 |
| 码头补录 | 先锁定、再拒绝 R1。09:04 才补写“09:00:40 已到” | €0.00 | €0.12 |
| A 没来，闸口提前签假记录 | 已登记模拟闸口签名的匹配凭据，码头引用它锁定，再拒绝 R1 | €0.03 | €0.15 |

第一项交付是在测试链上对同一份合约读出 3、0、3 欧分奖金及 15、12、15 欧分应收。现场剧本、真假标签、预期金额均不进入合约。现场是否到车，由签发到闸凭据的一方负责。

## 合约与演示约定

- 使用 Solidity、Foundry 和 Base Sepolia 测试网（chain ID 84532）。用欧分整数记账。Next.js、TypeScript、viem 做签名和展示，最终网页部署到 Vercel。
- 船代建单，货代签改派，码头签接受、锁定、拒绝或出闸核销。锁定时允许缺少闸口凭据，以便码头继续处理作业；缺据影响奖金。有效结案计一次，可以是出闸核销，或箱仍在场内时船代与码头共签取消。
- 模拟闸口用预登记角色地址签 EIP-712 消息，绑定链、合约、放货单、箱、车队、闸口、具体作业、授权版本、事件号及原始记录摘要。合约核验角色与字段，按事件号防重放，按成功登记的链上序号判先后。锁定当下固定其引用的匹配凭据，之后无法通过补录改变判定。
- 平台签认完整请求首次送达和有效回执收到的时间，合约按二者之差计算 15 分钟。重试沿用原始起点。仅扣除有记录、实际阻断处理的故障时段，重叠时段只扣一次。初次指派及该箱每次真实改派均须达标才可获月奖。
- 演示页并列显示现场剧本、链上事件、签名角色与恢复地址、中继钱包地址、合约事件序号、交易链接及合约读出的金额。本次测试的闸口与码头签名由同一团队在本地生成；Vercel 页面仅读取公开数据。中继钱包提交交易并付测试 gas，平台对业务时间作证。Base Sepolia 上的交易与本地测试结果须明确标记。

## 收入与成本

船代每箱付平台 €0.50。有效结案时码头取得 €0.12 基础费，全箱达标时另计最高 €0.03 月奖。月底按账单由银行转账。奖金、成本和时限是课堂参数，实际激励效果有待验证。

R1 重试沿用原签名、请求和回执，客户不再付费。只读查询维持原 €0.05 处理成本；若实际重传另耗 €0.01，由平台承担。若 R1 已获接受、B 已生效，此时改派 C 必须新签 R2，由码头再次确认并独立计时；客户暂不加价，平台示例总成本增至 €0.07，单箱奖金仍封顶 €0.03。

## Image credit

“Port of Long Beach” by formulanone, via [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Port_of_Long_Beach_(49531439316).jpg). The resized and cropped WebP version is available under [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/).

Church 按 Problem Analysis、Architectural Design、Economic Design、Technical Build 评分。最终交付包括幻灯片、GitHub 仓库、部署到 Vercel 的可用产品及六页论文。论文由学生自行撰写，AI 可协助研究和产品开发。
