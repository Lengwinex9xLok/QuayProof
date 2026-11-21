// Local testnet transaction coordinator. The browser wallet pays gas.
import { createServer } from 'node:http';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient, encodeFunctionData, fallback, getAddress, hashTypedData,
  http, keccak256, parseAbi, parseEventLogs, stringToHex, zeroHash,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';

const path = name => fileURLToPath(new URL('../' + name, import.meta.url));
const readJson = async name => JSON.parse(await readFile(path(name), 'utf8'));
const deployed = await readJson('deployments/base-sepolia.deployed.json');
const { abi } = await readJson('out/QuayProof.sol/QuayProof.json');
const address = getAddress(deployed.contractAddress);
const payer = getAddress(deployed.deployer);
const batcher = getAddress('0xca11bde05977b3631167028862be2a173976ca11');
const batchAbi = parseAbi(['function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])']);
const transport = url => http(url, {timeout: 12000, retryCount: 1, fetchOptions: {headers: {'User-Agent':'QuayProof-ReadOnly-Review/1.0'}}});
const rpc = createPublicClient({chain:baseSepolia,transport:fallback([transport('https://sepolia.base.org'),transport('https://base-sepolia-rpc.publicnode.com')])});
const hash = value => keccak256(stringToHex(value));
const transferValue = 0n; // Both wallet requests transfer zero ETH.
const run = 'QuayProof-classroom-20261121-01';
const cases = ['arrival','backfill','false-claim'].map((scenario,i) => {
  const name = run + '-' + (i+1);
  return {scenario,name,id:hash(name),releaseOrderId:hash(name+'/release'),containerId:hash(name+'/container')};
});
const A=hash('FLEET-A'), B=hash('FLEET-B'), gateId=hash('GATE-1'), R1=hash('R1');
const initial=hash('INITIAL_ASSIGNMENT'), locked=hash('GATE_LOCKED');
const t0=BigInt(Date.parse('2026-11-21T09:00:00Z')/1000);
const manifest='deployments/base-sepolia.three-cases.json';
const json=value=>JSON.stringify(value,(_,v)=>typeof v==='bigint'?v.toString():v,2);
const read = (name,args=[],blockNumber) => rpc.readContract({address,abi,functionName:name,args,blockNumber});
const same = (a,b) => a?.toLowerCase()===b?.toLowerCase();
const domain = {name:'QuayProof',version:'1',chainId:84532,verifyingContract:address};
let accounts;
async function signers() {
  if (accounts) return accounts;
  const material=await readJson('.local/demo-role-wallets.json');
  const pairs=await Promise.all(Object.entries(deployed.verifiedRoleAddresses).map(async ([role,expected])=>{
    const v=material[role].private_key;
    const account=privateKeyToAccount(v.startsWith('0x')?v:'0x'+v);
    if(!same(account.address,expected)||!same(await read(role),expected)) throw Error('Role mismatch: '+role);
    return [role,account];
  }));
  accounts=Object.fromEntries(pairs);
  return accounts;
}

async function jobCalls(c,stage) {
  const wallets=await signers(), calls=[];
  const event=name=>hash(c.name+'/'+name);
  const jobId=c.id, fleet=A, version=1n, lockId=event('lock-id');
  async function add(hashFn,func,roles,msg) {
    const tuple=abi.find(a=>a.type==='function'&&a.name===hashFn).inputs[0];
    const primaryType=tuple.internalType.split('.').at(-1);
    const typed={domain,types:{[primaryType]:tuple.components.map(({name,type})=>({name,type}))},primaryType,message:msg};
    const signatures=await Promise.all(roles.map(r=>wallets[r].signTypedData(typed)));
    calls.push({target:address,allowFailure:false,callData:encodeFunctionData({abi,functionName:func,args:[msg,...signatures]})});
    return hashTypedData(typed);
  }
  const arrival=()=>add('hashArrival','registerArrival',['gate'],{jobId,releaseOrderId:c.releaseOrderId,containerId:c.containerId,fleet,gateId,version,eventId:event('arrival'),recordHash:event('raw-gate-record'),arrivedAt:t0+40n});
  const delivery=(requestId,requestHash,receivedAt,label)=>add('hashDelivery','recordDelivery',['platform'],{jobId,requestId,requestHash,receivedAt,eventId:event(label)});
  const response=(requestId,requestHash,accepted,label)=>add('hashResponse','respond',['terminal'],{jobId,requestId,requestHash,accepted,lockId:accepted?zeroHash:lockId,reason:accepted?zeroHash:locked,eventId:event(label)});
  const receipt=(requestId,responseHash,receivedAt,label)=>add('hashReceipt','recordReceipt',['platform'],{jobId,requestId,responseHash,receivedAt,eventId:event(label)});
  if(stage===1) {
    const opened=await add('hashJob','createJob',['shippingAgent'],{jobId,releaseOrderId:c.releaseOrderId,containerId:c.containerId,initialFleet:A,gateId,eventId:event('open')});
    await delivery(initial,opened,t0-60n,'first-delivery');
    const ok=await response(initial,opened,true,'first-accept');
    await receipt(initial,ok,t0-30n,'first-receipt');
    const request=await add('hashRequest','requestReassignment',['forwarder'],{jobId,requestId:R1,fromFleet:A,toFleet:B,version,eventId:event('R1')});
    await delivery(R1,request,t0,'R1-delivery');
    const evidenceId=c.scenario==='backfill'?zeroHash:await arrival();
    await add('hashLock','lockJob',['terminal'],{jobId,lockId,fleet,version,evidenceId,eventId:event('lock')});
    const rejected=await response(R1,request,false,'R1-reject');
    await receipt(R1,rejected,t0+60n,'R1-receipt');
  } else {
    if(c.scenario==='backfill') await arrival();
    await add('hashCancellation','cancel',['shippingAgent','terminal'],{jobId,fleet,version,eventId:event('cancel')});
  }
  return calls;
}

async function status() {
  const block=await rpc.getBlockNumber({cacheTime:0});
  const jobs=await Promise.all(cases.map(c=>read('getJob',[c.id],block)));
  let next=0;
  if(jobs.every(j=>!j.exists)) next=1;
  else if(jobs.every(j=>j.exists&&!j.settled&&j.lockSequence>0n&&j.outstandingReceipts===0n)) next=2;
  else if(!jobs.every(j=>j.settled)) throw Error('Unexpected partial run. Inspect the existing jobs before sending.');
  return {block,next};
}
async function prepare(stage) {
  const s=await status();
  if(s.next!==stage) throw Error('Chain is at stage '+s.next+'. Refresh.');
  if(stage===2 && !(await existing()).transactions[1]) {
    const recovered=await recoverReceipts();
    if(!recovered.transactions[1])throw Error('Wait for the first transaction receipt.');
  }
  const calls=(await Promise.all(cases.map(c=>jobCalls(c,stage)))).flat();
  const data=encodeFunctionData({abi:batchAbi,functionName:'aggregate3',args:[calls]});
  const gas=await rpc.estimateGas({account:payer,to:batcher,data,value:transferValue});
  return {stage,chainId:84532,from:payer,to:batcher,value:'0x0',data,gasEstimate:String(gas),operations:calls.length,quotedAtBlock:String(s.block)};
}
async function existing() {
  try {return await readJson(manifest);} catch(e) {if(e.code!=='ENOENT')throw e;return {chainId:84532,contract:address,gasPayer:payer,immediateRelayer:batcher,run,transactions:{},cases};}
}
const save=async value=>{await writeFile(path(manifest+'.tmp'),json(value)+'\n');await rename(path(manifest+'.tmp'),path(manifest));};
const expectedCounts={1:29,2:4};
async function recoverReceipts(){
  const end=await rpc.getBlockNumber({cacheTime:0});
  const event=abi.find(entry=>entry.type==='event'&&entry.name==='Registered');
  const open=await read('JOB_TYPEHASH',[],end),close=await read('CANCEL_TYPEHASH',[],end);
  const found={};
  const first=BigInt(deployed.blockNumber);
  for(let right=end;right>=first;right-=1500n){
    const left=right-1499n>first?right-1499n:first;
    const events=await rpc.getLogs({address,event,args:{jobId:cases[0].id},fromBlock:left,toBlock:right});
    for(const log of events){
      if(log.args.action===open)found[1]=log.transactionHash;
      if(log.args.action===close)found[2]=log.transactionHash;
    }
    if(found[1])break;
  }
  for(const stage of [1,2])if(found[stage])await verifyReceipt(stage,found[stage]);
  return {atBlock:end,transactions:found,next:(await status()).next};
}
async function verifyReceipt(stage,txHash) {
  if(!/^0x[0-9a-f]{64}$/i.test(txHash)) throw Error('Invalid transaction hash.');
  const tx=await rpc.getTransaction({hash:txHash});
  const rec=await rpc.getTransactionReceipt({hash:txHash});
  if(rec.status!=='success'||!same(tx.from,payer)||!same(tx.to,batcher)||tx.value!==0n)throw Error('Unexpected transaction.');
  const logs=rec.logs.filter(l=>same(l.address,address));
  const registered=parseEventLogs({abi,logs,eventName:'Registered'});
  const expectedJobs=new Set(cases.map(c=>c.id));
  if(registered.length!==expectedCounts[stage]||!registered.every(l=>expectedJobs.has(l.args.jobId))||new Set(registered.map(l=>l.args.jobId)).size!==3)throw Error('Receipt does not match these three jobs.');
  const settled=parseEventLogs({abi,logs,eventName:'Settled'});
  if(settled.length!==(stage===2?3:0)) throw Error('Unexpected settlement count.');
  const result=await existing();
  if(result.transactions[stage]&&!same(result.transactions[stage].hash,txHash)) throw Error('Conflicting transaction for this stage.');
  result.transactions[stage]={hash:txHash,block:rec.blockNumber,gasUsed:rec.gasUsed,explorer:'https://sepolia.basescan.org/tx/'+txHash,
    events:registered.map(({args,logIndex})=>({jobId:args.jobId,sequence:args.sequenceNumber,action:args.action,digest:args.digest,signer:args.signer,relayer:args.relayer,logIndex}))};
  if(stage===2) {
    if(!result.transactions[1]||BigInt(result.transactions[1].block)>=rec.blockNumber)throw Error('Record the earlier lock transaction before settlement.');
    const arrivalAction=await read('ARRIVAL_TYPEHASH',[],rec.blockNumber);
    const backfill=registered.find(l=>l.args.jobId===cases[1].id&&l.args.action===arrivalAction);
    if(!backfill)throw Error('Missing gate backfill.');
    const evidence=await read('getEvidence',[backfill.args.digest],rec.blockNumber);
    result.cases=await Promise.all(cases.map(async(c,i)=>{
      const [j,bonus,total]=await Promise.all([read('getJob',[c.id],rec.blockNumber),read('monthlyBonusCents',[c.id],rec.blockNumber),read('totalPayableCents',[c.id],rec.blockNumber)]);
      if(!j.settled||j.evidenceAtLock!==(i!==1)||bonus!==(i===1?0n:3n)||total!==12n+bonus)throw Error('Unexpected outcome for '+c.name);
      if(i===1&&evidence.registeredSequence<=j.lockSequence)throw Error('Backfill was not later than lock.');
      return {...c,lockSequence:j.lockSequence,evidenceAtLock:j.evidenceAtLock,lockedEvidence:j.lockedEvidence,bonusCents:bonus,totalPayableCents:total,...(i===1?{lateEvidenceSequence:evidence.registeredSequence,lateEvidenceDigest:backfill.args.digest,lateRegisteredAt:evidence.registeredAt}: {})};
    }));
    result.verifiedAtBlock=rec.blockNumber;
  }
  await save(result);
  return {stage,hash:txHash,block:rec.blockNumber,cases:result.cases};
}

const args=globalThis.process?.argv||[];
const port=Number(globalThis.process?.env?.QUAY_PORT||8765), host='127.0.0.1:'+port;
const page=await readFile(path('tools/replay-wallet.html'));
if(await rpc.getChainId()!==84532||!await rpc.getCode({address:batcher})||!await rpc.getCode({address}))throw Error('Network or contract unavailable.');
if(args[2]==='--prepare') {
  const s=await status();
  if(s.next) {const q=await prepare(s.next); console.log(json({stage:q.stage,gas:q.gasEstimate,operations:q.operations,block:q.quotedAtBlock}));}
  else console.log('All jobs are settled.');
} else if(args[2]==='--recover') {
  console.log(json(await recoverReceipts()));
} else if(args[2]==='--verify') {
  console.log(json(await verifyReceipt(Number(args[3]),args[4])));
} else {
  createServer(async(req,res)=>{
    try{
      if(req.headers.host!==host) throw Error('Unexpected host.');
      res.setHeader('Cache-Control','no-store');
      res.setHeader('X-Content-Type-Options','nosniff');
      if(req.url==='/'&&req.method==='GET'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(page);}
      res.setHeader('Content-Type','application/json');
      if(req.url==='/status'&&req.method==='GET')return res.end(json({...await status(),payer,contract:address,transactions:(await existing()).transactions}));
      if(req.method!=='POST'||req.headers.origin!=='http://'+host) throw Error('Local page required.');
      if(req.url==='/prepare/1'||req.url==='/prepare/2') return res.end(json(await prepare(Number(req.url.at(-1)))));
      const m=req.url.match(/^\/verify\/([12])\/(0x[0-9a-fA-F]{64})$/);
      if(m) return res.end(json(await verifyReceipt(Number(m[1]),m[2])));
      res.statusCode=404;res.end('{}');
    }catch(e){res.statusCode=400;res.end(json({error:e.shortMessage||e.message}));}
  }).listen(port,'127.0.0.1',()=>console.log('Wallet helper http://'+host));
}
