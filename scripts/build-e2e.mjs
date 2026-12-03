import {build} from 'esbuild';
import {resolve} from 'node:path';
if(!process.argv[2])throw Error('temporary output path is required');
await build({entryPoints:['app.js'],outfile:process.argv[2],bundle:true,format:'iife',platform:'browser',target:'es2022',alias:{'@azure/msal-browser':resolve('tests/msal-mock.mjs'),'@azure/msal-browser/redirect-bridge':resolve('tests/msal-mock.mjs')}});
