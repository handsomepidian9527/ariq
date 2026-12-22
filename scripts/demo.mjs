// Run the real stdio server and SDK client against a synthetic, no-network provider.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const pin='a'.repeat(40);
const child = new StdioClientTransport({
  command:process.execPath,
  args:['--import',new URL('../examples/demo-fixture.mjs',import.meta.url).href,fileURLToPath(new URL('../dist/server.mjs',import.meta.url))],
  env:{ARIQ_ANONYMOUS:'1',ARIQ_NO_GH_TOKEN:'1'},
});
const client = new Client({name:'ariq-offline-demo',version:'1'});
async function call(name,args) {
  const result=await client.callTool({name,arguments:args});
  assert.ok(!result.isError && result.content[0]?.type === 'text');
  return JSON.parse(result.content[0].text);
}
try {
  await client.connect(child);
  const {tools}=await client.listTools();
  assert.equal(tools.length,7); assert.ok(tools.every(t=>t.annotations?.readOnlyHint));
  const read=await call('ariq_read_file',{repo:'demo/offline',ref:pin,path:'src/formats.ts',startLine:2,endLine:2,outputMode:'receipt'});
  assert.equal(read.format,'receipt-v1'); assert.match(read.content,/supportsPng/); assert.equal(read.pinnedCommitSha,pin);
  const unknown=await call('ariq_read_file',{repo:'demo/offline',ref:pin,path:'src/formats.ts',startLine:99});
  assert.equal(unknown.status,'out_of_range');
  console.log(JSON.stringify({source:'synthetic offline fixture, not a real project',transport:'real stdio',
    toolCount:tools.length,firstQuestion:'What capability is declared?',quotedEvidence:read.content,permalink:read.permalink,
    followUp:'Can this source establish line 99?',status:unknown.status,
    conclusion:'The fixture declares PNG support. It does not prove runtime behavior; line 99 is unavailable.'},null,2));
} finally { await client.close(); }
