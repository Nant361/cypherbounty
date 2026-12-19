import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { promisify } from "node:util";
import { decodeAbiParameters, decodeEventLog, decodeFunctionData, encodeFunctionResult, getAddress,
  keccak256, parseAbi, parseAbiParameters, toHex, zeroAddress, zeroHash } from "viem";
import { bscTestnet } from "viem/chains";
import { programEscrowAbi as abi } from "../../backend/packages/chain/src/abiV2.ts";
import { parseAmount } from "../../backend/packages/chain/src/input.ts";
import { token, tokenAbi } from "../../backend/shared/program.ts";
import { underlying } from "../src/lib/wrapping.ts";
import { code } from "./isolated.mjs";

const multi = parseAbi(["function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[] results)"]);
const assets = [...tokenAbi,...parseAbi([
  "function underlying() view returns (address)", "function rate() view returns (uint256)",
  "function symbol() view returns (string)", "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)",
])];
const frame = parseAbiParameters("address,address,bytes,bytes32[],bytes,bytes");
const state = parseAbiParameters("uint8,address,uint256,uint8,bytes32,bytes32,bool");

// Capture a single execution, then release each post-state only after the
// corresponding browser wallet submits the exact call as the correct actor.
async function trace(seed,project,author,data) {
  const {functionName,args:[award,recipient]} = decodeFunctionData({abi,data});
  assert.equal(functionName,"authorizeAward");
  assert.equal(recipient,author);
  const { stdout } = await promisify(execFile)("forge",["test","--offline","--color","never",
    "--match-contract","^BrowserAwardV2Test$","-vv"],{cwd:"backend",env:{...process.env,
    CB_TEST_V2_FIXTURE:seed, CB_TEST_V2_POLICY:project.policyHash, CB_TEST_V2_AWARD:award,
    CB_TEST_V2_AUTHORIZE:data,
  }}).catch(()=>{ throw Error("Browser consent or V2 settlement failed in Forge"); });
  assert.match(stdout,/\[PASS\] test_BrowserAwardV2\(\)/);
  const frames = [...stdout.matchAll(/^ +frame: (0x[\da-f]+) *$/gm)].map(([,raw])=>{
    const [from,to,call,topics,eventData,encoded] = decodeAbiParameters(frame,raw);
    const [statusOf,recipientOf,pendingId,pendingOperation,pendingAward,resultHandle,reputationRecorded] =
      decodeAbiParameters(state,encoded);
    assert.equal(to,project.address);
    assert.equal(recipientOf,author);
    const event = decodeEventLog({abi,topics,data:eventData});
    assert.equal(event.args.awardId,award);
    if (event.eventName==="AwardAuthorized") assert.equal(keccak256(data),call);
    return {from, to, data:event.eventName==="AwardAuthorized" ? data : call, event, log:{topics,data:eventData},
      state:{statusOf,recipientOf,pendingId,pendingOperation,pendingAward,resultHandle,reputationRecorded}};
  });
  assert.deepEqual(frames.map(f=>f.state.statusOf),[1,2,3,2,4,5,6,6]);
  assert.deepEqual(frames.map(f=>f.event.eventName),["AwardAuthorized","Requested","Finalized",
    "Requested","Finalized","Requested","Finalized","ReputationRecorded"]);
  const readings = [...stdout.matchAll(/^ +reading: (0x[\da-f]+) *$/gm)];
  assert.equal(readings.length,3);
  for (const [i,field,step] of [[0,"awardAmount",4],[1,"awardTransferred",6],[2,"reputation",7]]) {
    const [handle,value] = decodeAbiParameters(parseAbiParameters("bytes32,uint128"),readings[i][1]);
    assert.notEqual(handle,zeroHash);
    assert.equal(value,parseAmount("1"));
    frames[step].state[field] = handle;
    frames[step].reading = {field,handle,value};
  }
  return frames;
}

export async function awardChain(seed,project,author,origin) {
  const receipts = new Map(), errors = [], reveals = [];
  const fields = {
    owner:project.owner,triager:project.triager,initialTriager:project.triager,triagerEpoch:1n,nominatedTriager:zeroAddress,
    token,phase:1,maxReward:parseAmount(project.cap),settlementWindow:project.settlement,refundAfter:0n,policyHash:project.policyHash,
    nonceUsed:false,statusOf:0,recipientOf:zeroAddress,pendingId:0n,pendingOperation:0,pendingAward:zeroHash,
    resultHandle:zeroHash,reputationRecorded:false,
    // Amount handles become visible when each recorded operation completes.
    available:zeroHash,awardAmount:zeroHash,awardTransferred:zeroHash,reputation:zeroHash,
  };
  const collateral = { isOperator:false, confidentialBalanceOf:zeroHash, underlying, rate:1n, symbol:"cUSDCMock",
    decimals:6, balanceOf:0n, allowance:0n };
  let frames, award;
  const head = () => toHex(bscTestnet.contracts.multicall3.blockCreated + 100 + receipts.size * 3);
  const blockHash = n => keccak256(toHex("synthetic block " + BigInt(n)));
  function read(to,data) {
    if (data.startsWith("0x82ad56cb")) {
      const {args:[calls]} = decodeFunctionData({abi:multi,data});
      return encodeFunctionResult({abi:multi,functionName:"aggregate3",result:calls.map(c=>({
        success:true,returnData:read(c.target,c.callData),
      }))});
    }
    const address = getAddress(to);
    assert.ok([project.address,token,underlying].includes(address));
    const program = address === project.address, contract = program ? abi : assets;
    const {functionName,args} = decodeFunctionData({abi:contract,data});
    if (["statusOf","recipientOf","awardAmount","awardTransferred","reputationRecorded"].includes(functionName)) {
      award ??= args[0];
      assert.equal(args[0],award);
    }
    if (functionName==="reputation") assert.equal(args[0],author);
    const result = (program ? fields : collateral)[functionName];
    assert.notEqual(result,undefined,"Unsupported contract read " + functionName);
    return encodeFunctionResult({abi:contract,functionName,result});
  }
  function rpc({method,params}) {
    switch (method) {
      case "eth_chainId": return "0x61";
      case "eth_getCode": return code;
      case "eth_blockNumber": return head();
      case "eth_getBlockByNumber": {
        const number = params[0] === "latest" ? head() : params[0];
        return {number,hash:blockHash(number),timestamp:toHex(Math.floor(Date.now()/1000)),transactions:[]};
      }
      // No smart accounts in this fixture. viem verifies ordinary SIWE signatures locally.
      case "eth_call": return params[0].to ? read(params[0].to,params[0].data) : "0x";
      case "eth_estimateGas": return "0x100000";
      case "eth_getTransactionReceipt": return receipts.get(params[0]) ?? null;
      default: throw Error("Unexpected local RPC request " + method);
    }
  }
  const server = createServer(async(req,res)=>{
    if (req.headers.origin && req.headers.origin !== origin) return res.writeHead(403).end();
    res.setHeader("Access-Control-Allow-Origin",origin);
    res.setHeader("Access-Control-Allow-Headers","Content-Type");
    res.setHeader("Access-Control-Allow-Methods","POST");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    if (req.method !== "POST") return res.writeHead(405).end();
    try {
      let body = "";
      for await (const chunk of req) body += chunk;
      const call = JSON.parse(body);
      const response = {jsonrpc:"2.0",id:call.id,result:rpc(call)};
      res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify(response));
    } catch (error) {
      errors.push(error.message);
      res.writeHead(500).end();
    }
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  return {
    url:"http://127.0.0.1:" + server.address().port, close:()=>server.close(), errors, receipts, reveals,
    async send(account,tx) {
      assert.equal(getAddress(tx.from),account);
      assert.equal(getAddress(tx.to),project.address);
      assert.equal(BigInt(tx.value ?? 0),0n);
      if (!frames) {
        assert.equal(account,project.triager);
        frames = await trace(seed,project,author,tx.data);
        assert.equal(award,frames[0].event.args.awardId);
      }
      const step = frames[receipts.size];
      assert.ok(step && step.from === account && tx.data === step.data,"Wallet action diverged from V2 trace");
      Object.assign(fields,step.state,{nonceUsed:true});
      const transactionHash = keccak256(tx.data);
      const blockNumber = toHex(BigInt(head())+1n);
      const common = {transactionHash, blockNumber, blockHash:blockHash(blockNumber), transactionIndex:"0x0"};
      receipts.set(transactionHash,{...common,from:account,to:project.address,status:"0x1",type:"0x0",
        logs:[{...common,...step.log,address:project.address,logIndex:"0x0",removed:false}]});
      return transactionHash;
    },
    proof(account,method,request) {
      if (method==="reveal") {
        assert.equal(account,author);
        assert.equal(getAddress(request.contractAddress),project.address);
        const reading = frames[receipts.size-1].reading;
        assert.ok(reading && reading.handle===request.encryptedValue,"Unexpected recipient read");
        reveals.push(reading.field);
        return String(reading.value);
      }
      const {functionName,args} = decodeFunctionData({abi,data:frames[receipts.size].data});
      assert.equal(method,functionName);
      if (method==="reserve") {
        assert.equal(account,project.owner);
        assert.equal(getAddress(request.contractAddress),project.address);
        assert.equal(getAddress(request.userAddress),account);
        assert.equal(request.amount,String(parseAmount(fields.statusOf === 1 ? "70" : "1")));
        assert.equal(args[0],award);
        return {encryptedValues:[args[1]],inputProof:args[2]};
      }
      assert.equal(method,"finalize");
      assert.equal(request.handle,fields.resultHandle);
      assert.equal(args[0],fields.pendingId);
      return {outcome:args[1],decryptionProof:args[2]};
    },
  };
}
