import { randomBytes, randomUUID } from "node:crypto";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createMessage, encrypt, generateKey, decryptKey, readPrivateKey } from "openpgp";
import { keyStatement, escrow, triager } from "../../backend/shared/program.ts";
import { button, origin } from "./browser.mjs";

// In-memory keys and test-only HTTP fixtures. No reports or decisions hit the running API.
export async function reportsFixture(inbox, states) {
  const author = privateKeyToAccount(generatePrivateKey());
  const passphrase = randomBytes(18).toString("hex");
  const key = async () => {
    const { privateKey } = await generateKey({
      type:"curve25519", userIDs:[{name:"Local test"}], passphrase, format:"armored",
    });
    const locked = await readPrivateKey({armoredKey:privateKey});
    const secret = await decryptKey({privateKey:locked,passphrase});
    return { armor:secret.toPublic().armor(),fingerprint:secret.getFingerprint(),privateKey,secret };
  };
  const [sender,reviewer] = await Promise.all([key(),key()]);
  const wallet = inbox ? triager : author.address;
  const secret = inbox ? reviewer : sender;
  const own = { wallet, armor:secret.armor, fingerprint:secret.fingerprint };
  const authorKey = {wallet:author.address,armor:sender.armor,fingerprint:sender.fingerprint,
    signature:await author.signMessage({message:keyStatement(author.address,sender.fingerprint)})};
  const records = await Promise.all(states.map(async (state,i)=>{
    const id=randomUUID(),awardId="0x"+randomBytes(32).toString("hex");
    const fields={title:"Test label "+i,scope:"Reward workflow",severity:"Low",
      description:"Synthetic delayed receipt status.",expected:"Show the result."};
    const ciphertext=await encrypt({
      message:await createMessage({text:JSON.stringify({id,awardId,account:author.address,vault:escrow.address,fields})}),
      encryptionKeys:[sender.secret.toPublic(),reviewer.secret.toPublic()],signingKeys:sender.secret,format:"armored",
    });
    return {id,author:author.address,authorKey,awardId,state,ciphertext,created:new Date().toISOString(),
      consent:{deadline:Math.floor(Date.now()/1000)-60,awardId}};
  }));
  const decisions = [];
  const signed = [];
  return {
    records, decisions, signed, wallet,
    routes: async page => {
      await page.route(origin+"/api/keys",route=>route.fulfill({json:{own,reviewer:null}}));
      await page.route(origin+"/api/reports?*",route=>route.fulfill({json:records}));
      await page.route(origin+"/api/reports/*/*",route=>{
        const parts=new URL(route.request().url()).pathname.split("/");
        const record=records.find(r=>r.id===parts[3]);
        if (parts[4]==="context" && record) return route.fulfill({json:{
          events:[{date:record.created,kind:"state",revision:1,state:record.state}],notes:[],
        }});
        const body=route.request().postDataJSON();
        if (parts[4]==="decision"&&record&&inbox){
          decisions.push(body.state);
          record.state=body.state;
          return route.fulfill({json:{id:record.id,state:record.state}});
        }
        if(parts[4]==="consent"&&record&&!inbox&&body.awardId===record.awardId){
          record.consent=body;
          return route.fulfill({json:{id:record.id}});
        }
        return route.fulfill({status:400,json:{error:"Unexpected test request"}});
      });
    },
    signConsent: async ([from,raw])=>{
      const data=JSON.parse(raw);
      if (inbox || from.toLowerCase()!==author.address.toLowerCase() || data.primaryType!=="AwardConsent" ||
          data.domain.verifyingContract.toLowerCase()!==escrow.address.toLowerCase() ||
          Number(data.domain.chainId)!==97 || data.message.awardId!==records[0].awardId) throw Error("Unexpected consent");
      signed.push(data.message.awardId);
      return author.signTypedData(data);
    },
    unlock: async page=>{
      await page.locator("[name=passphrase]").fill(passphrase);
      await button(page,"Unlock key").click();
      await button(page,"Save backup").waitFor();
    },
    restore: async page=>{
      await page.locator("[name=backup]").setInputFiles({
        name:"synthetic.asc",mimeType:"application/pgp-keys",buffer:Buffer.from(secret.privateKey),
      });
      await page.locator("[name=passphrase]").fill(passphrase);
      await button(page,"Restore key").click();
      await button(page,"Save backup").waitFor();
    },
  };
}
