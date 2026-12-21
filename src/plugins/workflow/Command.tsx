import { useEffect, useState } from "react";
import type { Messages } from "../../preferences/messages";
import { usePort, type PortPool } from "../../serial/SharedPort";
import { defaultSend, type SendOptions } from "../../serial/settings";
import { buildPayload, type Ending } from "../../serial/traffic";
import { WorkbenchIcon } from "../../workbench/WorkbenchIcon";
import type { FlowNode } from "./graph";

export function CommandEditor({node,locked,copy,change}:{
  node:FlowNode;locked:boolean;copy:Messages;change:(node:FlowNode)=>void;
}) {
  const t=copy.serial.terminal;
  const options=node.sendOptions ?? defaultSend;
  const payload=buildPayload(node.config,options.format,options.ending);
  function update(patch:Partial<SendOptions>){
    change({...node,sendOptions:{...options,...patch}});
  }
  return <div className="flow-details command-editor">
    <label>{t.sendFormat}
      <select disabled={locked} value={options.format} onChange={e=>update({format:e.target.value==="hex"?"hex":"text"})}>
        <option value="text">UTF-8</option><option value="hex">HEX</option>
      </select>
    </label>
    {options.format==="text" && <label>{t.ending}
      <select disabled={locked} value={options.ending} onChange={e=>update({ending:e.target.value as Ending})}>
        {(["none","cr","lf","crlf"] as const).map(key=><option value={key} key={key}>{t.endings[key]}</option>)}
      </select>
    </label>}
    <label>{t.input}
      <textarea spellCheck={false} maxLength={2048} disabled={locked} rows={3}
        placeholder={options.format==="text"?"AT+VERSION?":"AA 55 01 0D 0A"}
        value={node.config} onChange={e=>change({...node,config:e.target.value})}/>
    </label>
    <small>{node.config && ("bytes" in payload ? payload.bytes.length+" B" : t.validation[payload.error])}</small>
    <p>{copy.workflow.help.command}</p>
  </div>;
}

export function CommandButton({node,pool,copy,target}:{
  node:FlowNode;pool:PortPool;copy:Messages["workflow"];target?:FlowNode;
}) {
  const serial=usePort(pool,target?.serial?.port ?? "");
  const [status,show]=useState<"sent"|"failed"|"busy">();
  const t=copy.action;
  const {format,ending}=node.sendOptions ?? defaultSend;
  const payload=buildPayload(node.config,format,ending);
  const unavailable=!node.config || "error" in payload ? t.configure :
    !target ? t.connect : !target.serial?.port ? copy.unbound :
    !serial?.connection || serial.waitingForPeer || serial.signals.break || serial.fileTransfer?.status==="sending" ? copy.offline : "";
  useEffect(()=>{
    if(!status || status==="busy")return;
    const id=window.setTimeout(()=>show(undefined),950);
    return ()=>window.clearTimeout(id);
  },[status]);
  async function send(){
    if(unavailable || !serial?.connection || !("bytes" in payload) || status==="busy")return;
    show("busy");
    try { show(await serial.send(payload.bytes)?"sent":"failed"); }
    catch {show("failed");}
  }
  return <button type="button" className="command-trigger" data-status={status}
    title={unavailable || (status && status!=="busy" ? t[status] : target?.serial?.port)}
    disabled={!!unavailable || status==="busy"} onClick={()=>void send()}>
    <WorkbenchIcon name="send" size={14}/><span>{t.send}</span>
    {status && <span role="status" className="command-status">{status==="busy"?"…":t[status]}</span>}
  </button>;
}
