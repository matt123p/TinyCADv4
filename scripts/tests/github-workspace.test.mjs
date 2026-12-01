import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runRegression } from './run-regression.mjs';

test('GitHub reads on demand, persists drafts, and commits only the staged bytes without force', async () => {
  await runRegression(`
    import assert from 'node:assert/strict';
    import { GitHubWorkspace, githubRoot } from './src/io/cloud/githubWorkspace';
    const A='a'.repeat(40), B='b'.repeat(40), T='c'.repeat(40), U='d'.repeat(40), F='e'.repeat(40), N='f'.repeat(40);
    const saved=new Map();
    const store={read:async key=>structuredClone(saved.get(key)),write:async(key,value)=>{saved.set(key,structuredClone(value));}};
    const calls=[];let head=A, failPublish=false, uploaded='', truncate=false;
    const transport=async(path,options)=>{
      calls.push({path,...options}); const body=options.body ? JSON.parse(options.body) : undefined;
      const ok=(value,status=200)=>new Response(JSON.stringify(value),{status});
      if(path.startsWith('user/installations/1/repositories'))return ok({repositories:[{name:'circuits',full_name:'alice/circuits',default_branch:'main',owner:{login:'alice'}}]});
      if(path.startsWith('user/installations?'))return ok({installations:[{id:1}]});
      if(path.includes('/branches?'))return ok([{name:'main',commit:{sha:head}}]);
      if(path.includes('/git/ref/heads/'))return ok({object:{sha:head}});
      if(path.includes('/git/commits/')&&options.method==='GET')return ok({tree:{sha:head===A?T:U}});
      if(path.includes('/git/trees/')&&options.method==='GET')return ok({truncated:truncate,tree:[{path:'circuit.dsn',sha:head===A?F:N,type:'blob',mode:'100644',size:3},{path:'other.pdf',sha:F,type:'blob',mode:'100644',size:3}]});
      if(path.includes('/git/blobs/')&&options.method==='GET')return ok({encoding:'base64',size:3,content:btoa('old')});
      if(path.endsWith('/git/blobs')){uploaded=atob(body.content);return ok({sha:N});}
      if(path.endsWith('/git/trees')){assert.equal(body.base_tree,T);assert.equal(body.tree.length,1);assert.equal(body.tree[0].path,'circuit.dsn');return ok({sha:U});}
      if(path.endsWith('/git/commits')){assert.deepEqual(body.parents,[A]);return ok({sha:B});}
      if(path.includes('/git/refs/heads/')){assert.equal(body.force,false);if(failPublish)return ok({message:'non-fast-forward'},422);head=body.sha;return ok({object:{sha:head}});}
      throw new Error('Unexpected GitHub request: '+path);
    };
    const root=githubRoot('alice','circuits','main'),file=root+'/circuit.dsn';
    const data=text=>new TextEncoder().encode(text);
    const workspace=new GitHubWorkspace('account',transport,store);
    export default (async()=>{
      const repositories=await workspace.request({operation:'list',folder:'/',tree:true});
      assert.equal(repositories[0].name,'alice/circuits');
      const listed=await workspace.request({operation:'list',folder:root,tree:true});
      assert.equal(listed.length,2);
      assert.equal(calls.filter(call=>call.path.includes('/git/blobs')).length,0,'browsing must not download file contents');
      const opened=await workspace.request({operation:'read',id:file});
      assert.equal(new TextDecoder().decode(opened.data),'old');
      assert.equal(calls.filter(call=>call.path.includes('/git/blobs/')).length,1);
      const write=await workspace.request({operation:'write',folder:root,name:'circuit.dsn',id:file,version:opened.version,data:data('one')});
      assert.equal(calls.filter(call=>call.method!=='GET').length,0,'Save must keep edits local');
      await workspace.request({operation:'git',folder:root,request:{command:'stage',path:'circuit.dsn'}});
      const reviewed=await workspace.request({operation:'git',folder:root,request:{command:'status'}});
      await workspace.request({operation:'write',folder:root,name:'circuit.dsn',id:file,version:write.version,data:data('two')});
      head=B;
      const writesBefore=calls.filter(call=>call.method!=='GET').length;
      await assert.rejects(workspace.request({operation:'git',folder:root,request:{command:'commit',message:'Change',token:reviewed.stagedToken}}));
      assert.equal(calls.filter(call=>call.method!=='GET').length,writesBefore,'a moved branch must be rejected before creating objects');
      head=A;
      failPublish=true;
      await assert.rejects(workspace.request({operation:'git',folder:root,request:{command:'commit',message:'Change',token:reviewed.stagedToken}}));
      assert.equal(Object.keys([...saved.values()][0].changes).length,1,'rejected publication must preserve staged and working edits');
      failPublish=false;
      const committed=await workspace.request({operation:'git',folder:root,request:{command:'commit',message:'Change',token:reviewed.stagedToken}});
      assert.equal(uploaded,'one','commit must use reviewed staged content, not newer saved content');
      assert.equal(committed.changes[0].working,'M');assert.equal(committed.changes[0].index,'.');
      const reloaded=new GitHubWorkspace('account',transport,store);
      const restored=await reloaded.request({operation:'read',id:file});
      assert.equal(new TextDecoder().decode(restored.data),'two','uncommitted edits must survive a new workspace instance');
      await workspace.request({operation:'write',folder:root,name:'constructor',data:data('safe')});
      assert.equal(new TextDecoder().decode((await workspace.request({operation:'read',id:root+'/constructor'})).data),'safe');
      await assert.rejects(workspace.request({operation:'write',folder:root+'/.github/workflows',name:'build.yml',data:data('blocked')}));
      const anotherAccount=new GitHubWorkspace('different-account',transport,store);
      assert.equal((await anotherAccount.request({operation:'git',folder:root,request:{command:'status'}})).changes.length,0,'drafts must be partitioned by account');
      truncate=true;
      await assert.rejects(new GitHubWorkspace('account',transport,store).request({operation:'list',folder:root,tree:true}));
      truncate=false;
      assert.ok(calls.every(call=>!/(clone|archive|zipball|tarball)/.test(call.path)));
      await assert.rejects(workspace.request({operation:'git-clone',source:'https://github.com/alice/circuits',name:'copy'}));
    })();
  `, { moduleStubs: { './cloudSession': 'export const cloudFileFetch = () => { throw new Error("Unexpected live GitHub transport"); };' } });
});

test('browser GitHub requests use the provider adapter and preserve Git object IDs', async () => {
  const { loadComponent } = await import('./load-component.mjs');
  const previous = process.env.TARGET_SYSTEM;
  process.env.TARGET_SYSTEM = 'web';
  const sha = 'a'.repeat(40), root = '/alice~circuits~main';
  const calls = [];
  try {
    const provider = loadComponent('src/io/cloud/storageProvider.ts', {});
    const storage = { async request(request) {
      calls.push(request);
      assert.equal(request.folder, root);
      return request.request.command === 'graph' ? [{ id: sha, parents: [sha] }]
        : { root, head: sha, branches: [{ name: 'main', id: sha }], changes: [] };
    } };
    const { projectRequest } = loadComponent('src/io/projects.ts', {
      './cloud/storageProvider': { ...provider, connectedStorage: key => key === 'github' ? storage : undefined },
      './cloud/cloudActivity': { withCloudActivity: task => task() },
      './workspace/serverStorage': { serverStorage() { throw new Error('Generic Git must not handle a browser GitHub request'); } },
    });
    const status = await projectRequest({ operation: 'git', folder: 'github:' + root, request: { command: 'status' } });
    assert.equal(status.root, 'github:' + root);
    assert.equal(status.head, sha);
    assert.equal(status.branches[0].id, sha);
    const graph = await projectRequest({ operation: 'git', folder: 'github:' + root, request: { command: 'graph' } });
    assert.equal(graph[0].id, sha);
    assert.equal(calls.length, 2);
  } finally {
    if (previous === undefined) delete process.env.TARGET_SYSTEM;
    else process.env.TARGET_SYSTEM = previous;
  }
});
