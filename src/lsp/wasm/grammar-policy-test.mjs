import process from 'node:process';
import assert from 'node:assert/strict';
import {readFile,writeFile,appendFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {WASI} from 'node:wasi';
import {validateSelectedCompletionPair,validateOutsidePhpCompletion,validateOnTypeFormattingEdits} from './completion-contract.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const provenancePath=path.resolve(process.argv[2]);
const provenance=JSON.parse(await readFile(provenancePath));
const grammarBytes=await readFile(path.join(root,'grammar-inputs/manifest.json'));
assert.equal(sha(grammarBytes),'47f8e384bc39aff7b6e28986eb674b080f55d25b307784b4b00fe7281d693e8d');
const grammar=JSON.parse(grammarBytes);
assert.equal(provenance.phase,'B');
assert.equal(sha(await readFile(path.join(root,'patches/phase-b-versioned-target.patch'))),grammar.runtimePatchSHA);
assert.equal(sha(await readFile(path.join(root,'patches/phase-b-versioned-target.files.json'))),grammar.runtimeFileManifestSHA);
assert.equal(provenance.source?.archiveSha256,'f5861b581a5503c7bf033df82390d08fbc9a971fa769afa90a310d0c623eb59d');
assert.equal(provenance.source?.cargoLockSha256,'0a601fc471628943f15c4e3f97649b99417b1037cf4f824bd835e8a3a12fad1d');
assert.match(provenance.grammarInputs?.workspaceExpectedSha256??'',/^[a-f0-9]{64}$/);
assert.equal(provenance.source?.commit,'49b9a7513ed19cbbfb79d5d08a3f3693ffb2b668');
assert.equal(provenance.source?.appliedPhaseBPatchSha256,grammar.runtimePatchSHA);
assert.equal(provenance.source?.appliedFileManifestSha256,grammar.runtimeFileManifestSHA);
assert.equal(provenance.grammarInputs?.manifestSha256,sha(grammarBytes));
assert.equal(provenance.grammarInputs?.archiveSha256,grammar.archiveSHA);
assert.equal(provenance.grammarInputs?.patchSha256,grammar.patchSHA);
assert.equal(provenance.grammarInputs?.magoVersion,'1.58.2');
assert.equal(provenance.grammarInputs?.workspaceLockSha256,'49cbee481a57eebeaffe997a819bb3d8d47b4e3814c01483a31de9a7fec8815b');
assert.equal(provenance.stubs?.commit,'2049ca3cfa1feabf52db074108fe776a5713cf02');
assert.ok(['5.6','7.0','7.1','7.2','7.3','7.4','8.0','8.1','8.2','8.3','8.4','8.5','8.6'].includes(provenance.phpTarget));
const binaryPath=path.resolve(path.dirname(provenancePath),provenance.artifact.path??provenance.artifact.file);
const binary=await readFile(binaryPath);assert.equal(sha(binary),provenance.artifact.sha256);assert.equal(binary.length,provenance.artifact.bytes);
const inputBytes=grammarBytes;
const target=provenance.phpTarget,modern=Number(target.split('.')[0])>=8;
const log=path.join(path.dirname(provenancePath),'focused-requests.jsonl');
const module=await WebAssembly.compile(binary);let calls=0,completionPayloads=0,onTypeResponses=0;const accepted=[];
async function client(){
 const wasi=new WASI({version:'preview1',args:[],env:{}});const instance=await WebAssembly.instantiate(module,wasi.getImportObject());wasi.initialize(instance);let id=0;
 const send=async(method,params,notification=false)=>{
  const request={jsonrpc:'2.0',...(notification?{}:{id:++id}),method,params};const bytes=new TextEncoder().encode(JSON.stringify(request));const p=instance.exports.lsp_alloc(bytes.length);assert.notEqual(p,0);new Uint8Array(instance.exports.memory.buffer,p,bytes.length).set(bytes);let response=null;const output=instance.exports.lsp_handle(p,bytes.length);const len=instance.exports.lsp_response_len();
  try{if(output){assert.ok(len>0);response=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(instance.exports.memory.buffer,output,len)));}}finally{if(output)instance.exports.lsp_dealloc(output,len);instance.exports.lsp_dealloc(p,bytes.length);}
  await appendFile(log,JSON.stringify({target,request,response})+'\n');
  if(notification){assert.equal(response,null);return null;}
  calls++;assert.equal(response?.jsonrpc,'2.0');assert.equal(response.id,request.id);assert.equal(response.error,undefined);assert.ok(Object.hasOwn(response,'result'));return response;
 };
 const initialized=await send('initialize',{});assert.equal(initialized.result.serverInfo.version,provenance.buildIdentity);assert.deepEqual(initialized.result.capabilities.documentOnTypeFormattingProvider,{firstTriggerCharacter:'\n'});return send;
}
function items(response){const got=response.result;if(got===null)return [];return Array.isArray(got)?got:got.items;}
function position(source,needle){assert.equal(source.indexOf(needle),source.lastIndexOf(needle),'unique authored cursor marker');const prefix=source.slice(0,source.indexOf(needle)+needle.length);const lines=prefix.split('\n');return {line:lines.length-1,character:lines.at(-1).length};}
async function open(send,uri,source){await send('textDocument/didOpen',{textDocument:{uri,languageId:'php',version:1,text:source}},true);}
async function selected(send,uri,source,pos,label){const response=await send('textDocument/completion',{textDocument:{uri},position:pos,context:{triggerKind:1}});const item=items(response).find(item=>item.label===label);return {response,item};}
try{
 {const send=await client(),uri='file:///grammar-wasi-admission.php',source='<?php\n$data=["name"=>7];\n#[A("?>")] class C{}\necho $data[\'na\'];\n';await open(send,uri,source);
 for(const warm of [false,true]){const {response,item}=await selected(send,uri,source,{line:3,character:14},'name');if(!modern){validateOutsidePhpCompletion(response);continue;}assert.ok(item);const resolved=(await send('completionItem/resolve',item)).result;const expected={label:'name',kind:5,detail:'name: 7',filterText:'name',textEdit:{range:{start:{line:3,character:12},end:{line:3,character:16}},newText:"name']"},document:source.replace("$data['na']","$data['name']")};const documents=validateSelectedCompletionPair(source,item,resolved,expected);completionPayloads+=2;accepted.push({family:'admission',warm,source,...documents});}}
 for(const [shape,header] of [['same','#[A] class LegacyCommentOnlyProbe {}'],['separate','#[A]\nclass LegacyCommentOnlyProbe {}'],['plain','class LegacyCommentOnlyProbe {}']]){
 const send=await client(),uri=`file:///grammar-wasi-${shape}.php`,source=`<?php\n/** OWN_DECLARATION_DOC */\n${header}\necho (new Leg) instanceof LegacyCommentOnlyProbe ? 7 : 99;\n`;await open(send,uri,source);const pos=position(source,'new Leg');
 for(const warm of [false,true]){const {item}=await selected(send,uri,source,pos,'LegacyCommentOnlyProbe');if(!modern&&shape==='same'){assert.equal(item,undefined);continue;}assert.ok(item,`valid ${shape} declaration`);const resolved=(await send('completionItem/resolve',item)).result;const text='LegacyCommentOnlyProbe()$0';const expected={label:'LegacyCommentOnlyProbe',kind:7,detail:'LegacyCommentOnlyProbe',filterText:'LegacyCommentOnlyProbe',insertText:text,insertTextFormat:2,data:{c:'',m:'LegacyCommentOnlyProbe',k:'class',u:uri},textEdit:{range:{start:{line:pos.line,character:pos.character-3},end:pos},newText:text},document:source.replace('new Leg)','new LegacyCommentOnlyProbe())')};const documents=validateSelectedCompletionPair(source,item,resolved,expected);assert.deepEqual(resolved.documentation,{kind:'markdown',value:'OWN_DECLARATION_DOC\n\n```php\n<?php\nclass LegacyCommentOnlyProbe\n```'});completionPayloads+=2;accepted.push({family:'index',shape,warm,source,...documents});}}
 {const send=await client(),uri='file:///grammar-wasi-ontype.php',source='<?php\n#[A("?>")] class C{}\n/**\n\nfunction greet($name) { return $name; }\necho greet(7);\n';await open(send,uri,source);const comment='/**\n * @param mixed $name\n *\n * @return mixed\n */';const edits=[{range:{start:{line:2,character:0},end:{line:4,character:0}},newText:comment+'\n'}];for(const warm of [false,true]){const response=await send('textDocument/onTypeFormatting',{textDocument:{uri},position:{line:3,character:0},ch:'\n',options:{tabSize:4,insertSpaces:true}});const expectedDocument=modern?'<?php\n#[A("?>")] class C{}\n'+comment+'\nfunction greet($name) { return $name; }\necho greet(7);\n':source;const document=validateOnTypeFormattingEdits(source,response.result,modern?edits:null,expectedDocument);accepted.push({family:'onType',warm,source,document});onTypeResponses++;}}

 if(!modern){const send=await client(),uri='file:///grammar-wasi-legacy-comment.php';const source='<?php\nclass LegacyCommentOnlyProbe {}\n#[A] echo (new Leg) instanceof LegacyCommentOnlyProbe ? 7 : 99;\n';await open(send,uri,source);for(const warm of [false,true]){const {response}=await selected(send,uri,source,{line:2,character:18},'LegacyCommentOnlyProbe');validateOutsidePhpCompletion(response);accepted.push({family:'legacy-comment',warm,source,document:source});}}
 // Lexer fix and public completion contracts are distinct: these check actual WASM payloads,
 // while the native token/CST oracle checks original-byte spans and decoded values.
 const openerCases=JSON.parse(await readFile(path.join(root,'grammar-opener-cases.json'),'utf8'));
 assert.equal(openerCases.length,34);
 for(const fixture of openerCases.filter(f=>f.publicCheck)){
  const send=await client(),declarationURI=`file:///grammar-opener-${fixture.name}.php`;
  await open(send,declarationURI,fixture.source);
  const uri=`file:///grammar-opener-${fixture.name}-consumer.php`,source='<?php\necho (new OpenerP) instanceof OpenerProbe ? 7 : 99;\n';
  await open(send,uri,source);
  for(const warm of [false,true]){
   const {item}=await selected(send,uri,source,{line:1,character:17},'OpenerProbe');assert.ok(item);
   const resolved=(await send('completionItem/resolve',item)).result;
   const text='OpenerProbe()$0';
   const expected={label:'OpenerProbe',kind:7,detail:'OpenerProbe',filterText:'OpenerProbe',data:{c:'',m:'OpenerProbe',k:'class',u:uri},insertText:text,insertTextFormat:2,textEdit:{range:{start:{line:1,character:10},end:{line:1,character:17}},newText:text},document:fixture.publicExpectedConsumer};
   const documents=validateSelectedCompletionPair(source,item,resolved,expected);
   assert.deepEqual(resolved.documentation,{kind:'markdown',value:'LEXER_G3_DOC\n\n```php\n<?php\nclass OpenerProbe\n```'});
   completionPayloads+=2;accepted.push({family:'opener',name:fixture.name,warm,source,...documents});
  }
 }
 await writeFile(path.join(path.dirname(provenancePath),'focused-accepted.json'),JSON.stringify(accepted,null,2)+'\n');
 await writeFile(path.join(path.dirname(provenancePath),'focused-summary.json'),JSON.stringify({target,calls,checkedCompletionPayloads:completionPayloads,onTypeResponses,artifactSHA:sha(binary),provenanceSHA:sha(await readFile(provenancePath)),harnessSHA:sha(await readFile(fileURLToPath(import.meta.url))),inputSHA:sha(inputBytes),passed:true,scope:'L01/L02 and bounded L06 original authored controls; legacy-comment negative included; no autoload/full lifecycle/UI/all12 claim'},null,2)+'\n');console.log(JSON.stringify({target,calls,completionPayloads,onTypeResponses,passed:true}));
}catch(error){await writeFile(path.join(path.dirname(provenancePath),'focused-failure.json'),JSON.stringify({target,calls,completionPayloads,onTypeResponses,error:String(error),stack:error.stack,artifactSHA:sha(binary)},null,2)+'\n');throw error;}
