import {configuration,installPrivateConfig} from './config.mjs';
import {verifyImage} from './verify-image.mjs';
import {createMonitor,observedWorker,writeState} from './monitor.mjs';
import {safeCode} from '../ops/workstation-config.mjs';

// Fixed event fields only; never print a raw error, config, job or HTTP response.
const event=(name,extra={})=>process.stdout.write(JSON.stringify({event:name,atUtc:new Date().toISOString(),...extra})+'\n');
try{
  await verifyImage();const {env,summary}=await configuration();await installPrivateConfig(env);
  if(process.argv.includes('--check-config'))event('power_tool.docker.configuration_verified',{workerStarted:false,claimsMade:0,node:process.versions.node,bridgeHttpsVerification:true,databaseSsl:summary.databaseTls,databasePrivateNetworkApproved:summary.databasePrivateNetworkApproved});
  else{
    const {Worker}=await import('../worker/main.mjs');const {createExecutor}=await import('../worker/executor.mjs');
    const monitor=createMonitor(),executor=await createExecutor({publicUrl:env.PUBLIC_APP_URL});
    const original=executor.health.bind(executor);executor.health=async()=>{const status=await original();monitor.database(status);return status;};
    const Watched=observedWorker(Worker,monitor);
    const worker=new Watched({url:env.PT_WORKER_BRIDGE_URL,key:env.PT_WORKER_KEY,id:env.PT_WORKER_ID,executor,pollMs:Number(env.PT_WORKER_POLL_MS||250)});
    let ending=false,writePending=false,forceTimer;
    const stop=reason=>{
      if(ending)return;ending=true;monitor.stop();worker.stop();
      if(reason==='watchdog')process.exitCode=1;
      event('power_tool.docker.stopping',{reason});
      forceTimer=setTimeout(()=>process.exit(reason==='signal'?0:1),30000);forceTimer.unref();
    };
    const signal=()=>stop('signal');process.on('SIGTERM',signal);process.on('SIGINT',signal);
    const tick=async()=>{
      if(writePending)return;writePending=true;
      try{if(monitor.expired())stop('watchdog');await writeState(monitor.snapshot());}
      catch{stop('health_state_write_failed');process.exitCode=1;}
      finally{writePending=false;}
    };
    await tick();const interval=setInterval(tick,5000);interval.unref();
    event('power_tool.docker.starting',{node:process.versions.node,poolMax:2,concurrency:1});
    try{await worker.start();}finally{
      clearInterval(interval);monitor.stop();await writeState(monitor.snapshot()).catch(()=>{});
      await executor.close();clearTimeout(forceTimer);process.off('SIGTERM',signal);process.off('SIGINT',signal);
    }
  }
}catch(error){event('power_tool.docker.failed',{code:safeCode(error)});process.exitCode=1;}
