import {processes} from '../tests/fixtures/process-stack.mjs';
const stack=await processes({items:120,requests:60});
process.stdout.write('Synthetic Power Tool: '+stack.base+'/power-tool/\nFixture-only accounts: test-admin / synthetic-admin-password-5 ; test-reviewer / synthetic-reviewer-password-5\nNo production services or data are used. Ctrl+C cleans up this fixture.\n');
let stopping=false;const stop=async()=>{if(stopping)return;stopping=true;await stack.close();process.exit(0);};process.on('SIGINT',stop);process.on('SIGTERM',stop);
