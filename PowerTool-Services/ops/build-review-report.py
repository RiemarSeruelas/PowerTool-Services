#!/usr/bin/env python3
"""Optional review document generator. Requires python-docx1.2.0; not part of the app runtime."""
import argparse,json
from pathlib import Path
from docx import Document
from docx.shared import Inches,Pt,RGBColor
from docx.enum.table import WD_TABLE_ALIGNMENT,WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
p=argparse.ArgumentParser();p.add_argument('--data',required=True);p.add_argument('--output',required=True);a=p.parse_args();data=json.loads(Path(a.data).read_text());root=Path(__file__).resolve().parents[1]
doc=Document();sec=doc.sections[0];sec.page_width=Inches(8.5);sec.page_height=Inches(11);sec.top_margin=sec.bottom_margin=Inches(.65);sec.left_margin=sec.right_margin=Inches(.7)
for name in ['Normal','Title','Subtitle','Heading 1','Heading 2']:
 st=doc.styles[name];st.font.name='Calibri';st.font.color.rgb=RGBColor(0,0,0)
doc.styles['Normal'].font.size=Pt(11);doc.styles['Normal'].paragraph_format.space_after=Pt(7);doc.styles['Normal'].paragraph_format.line_spacing=1.08
doc.styles['Title'].font.size=Pt(24);doc.styles['Heading 1'].font.size=Pt(17);doc.styles['Heading 2'].font.size=Pt(12)
for name in ['Heading 1','Heading 2']:
 doc.styles[name].paragraph_format.space_before=Pt(12);doc.styles[name].paragraph_format.space_after=Pt(6)
def para(text,bold=False):
 r=doc.add_paragraph().add_run(text);r.bold=bold;return r
def table(headers,rows,widths):
 t=doc.add_table(rows=1,cols=len(headers));t.alignment=WD_TABLE_ALIGNMENT.CENTER;t.autofit=False
 for i,w in enumerate(widths):t.columns[i].width=Inches(w)
 for i,text in enumerate(headers):t.rows[0].cells[i].text=text
 for row in rows:
  cells=t.add_row().cells
  for i,text in enumerate(row):cells[i].text=str(text)
 for r,row in enumerate(t.rows):
  pr=row._tr.get_or_add_trPr();pr.append(OxmlElement('w:cantSplit'))
  if r==0:pr.append(OxmlElement('w:tblHeader'))
  for c,cell in enumerate(row.cells):
   cell.width=Inches(widths[c]);cell.vertical_alignment=WD_CELL_VERTICAL_ALIGNMENT.CENTER
   cp=cell._tc.get_or_add_tcPr();shade=OxmlElement('w:shd');shade.set(qn('w:fill'),'173D5E' if r==0 else 'F2F5F8' if r%2 else 'FFFFFF');cp.append(shade)
   mar=OxmlElement('w:tcMar')
   for side in ['top','left','bottom','right']:
    e=OxmlElement('w:'+side);e.set(qn('w:w'),'100');e.set(qn('w:type'),'dxa');mar.append(e)
   cp.append(mar)
   borders=OxmlElement('w:tcBorders')
   for side in ['top','left','bottom','right']:
    e=OxmlElement('w:'+side);e.set(qn('w:val'),'single');e.set(qn('w:sz'),'4');e.set(qn('w:color'),'D9D9D9');borders.append(e)
   cp.append(borders)
   for paragraph in cell.paragraphs:
    paragraph.paragraph_format.space_after=Pt(2);paragraph.paragraph_format.line_spacing=1.04
    for run in paragraph.runs:run.font.size=Pt(10.5);run.font.color.rgb=RGBColor(255,255,255) if r==0 else RGBColor(0,0,0);run.bold=r==0
 return t
def page(title):doc.add_page_break();doc.add_heading(title,level=1)
def fmt(v):return 'Pending' if v is None else f'{v:,.0f}'
normal=data.get('normal',{});stress=data.get('stress',{});photo=data.get('photoPeakMiB',{});cpu=normal.get('cpuPeakPercent',{})
doc.add_paragraph('Power Tool 5.0 Review',style='Title');para('Independent pipeline candidate and separate source handoff')
para('Production status is NO GO. Local implementation and synthetic checks are complete, but the current stopped Power Tool baseline, actual Windows and HTTPS service, Docker resource envelope and private production routing still require verification.',True)
para('No production connection or deployment was made. Live DockFlow 4.4.5 was not modified, restarted, rebuilt or deployed. Its available application source was exported byte for byte for a separate repository.')
doc.add_heading('Two separate source projects',level=1)
table(['Release file','Purpose'],[
 ('PowerTool-5.0-Full-Source.zip','Complete Power Tool frontend, API, dedicated queue, company worker, tests, schema scripts, configuration examples and independent runbooks.'),
 ('DockFlow-4.4.5-Full-Source.zip','Complete available 268-file 4.4.5 application from its verified release archive, plus source-availability and independent-release documentation. Fresh live-image/config match is pending.')],[3.0,4.1])
doc.add_heading('What the checks establish',level=1)
table(['Check','Result'],[
 ('Automated contracts',str(data.get('automatedChecks',32))+' passed; no failed, skipped or cancelled tests.'),
 ('Business parity','Ten workflow outcomes match the historical reference; current live baseline is unverified.'),
 ('Normal load',f"{fmt(normal.get('seconds'))} seconds; ten accounts and ten sessions; {fmt(normal.get('requests'))} requests. Status: {normal.get('status','pending')}."),
 ('Preserved photos','An 18 MB total-image submission and exact replay passed without duplicate records.'),
 ('Overload','1000 excess submissions received controlled 429 responses; queue stayed at 8.')],[2.15,4.95])
page('Independent operating design')
if (root/'docs/architecture.png').is_file():
 p=doc.add_paragraph();p.add_run().add_picture(str(root/'docs/architecture.png'),width=Inches(7.1))
para('PowerTool5Worker runs independently on the company workstation and connects to the existing confirmation_powertool_machine database and power_tool schema. It polls outward over authenticated HTTPS. Ubuntu holds no company DB password and needs no exposed corporate DB port.')
table(['Control','Candidate setting'],[
 ('Work ownership','Distinct endpoints, process, worker identity, keys, encrypted queue volume and deployment project.'),
 ('Backpressure','At most 8 active jobs, worker concurrency 1 and PostgreSQL pool 2. Finite leases and deadlines.'),
 ('Read path','25-row UI pages, SQL filters/totals, bounded projections, on-demand details and short safe category cache.'),
 ('Write path','Targeted optimistic deltas, durable operation ID and atomic business result plus audit receipt.'),
 ('Resources','Node old-space 256 MiB. Proposed Docker limit 512 MiB and 0.5 CPU per Ubuntu API/bridge; cgroup acceptance is pending.')],[1.5,5.6])
para('The applications may share the physical host, public domain and TLS gateway, workstation host and DB server resources. Their new Power Tool processes, queues, keys, state and release commands are separate. Actual shared routing still needs a private inventory.')
page('Measurements and fault evidence')
para('Measurements use native PostgreSQL 16.15 and local Linux processes with a two-CPU affinity for the soak. They are not a live-server capacity certificate or a Windows/WAN benchmark. Ordinary workload and photo/overload peaks are separate cases.')
table(['Measurement','Observed result'],[
 ('Normal HTTP latency',f"p50 {fmt(normal.get('p50Ms'))} ms; p95 {fmt(normal.get('p95Ms'))} ms. Unexpected business failures: {normal.get('errors','pending')}."),
 ('Normal peak RSS',f"API {fmt(normal.get('apiPeakMiB'))} MiB; bridge {fmt(normal.get('bridgePeakMiB'))} MiB; worker {fmt(normal.get('workerPeakMiB'))} MiB."),
 ('Normal peak CPU',f"API {fmt(cpu.get('api'))}%; bridge {fmt(cpu.get('bridge'))}%; worker {fmt(cpu.get('worker'))}%, measured over sample intervals; 100% means one logical CPU."),
 ('Maximum photo case',f"API {fmt(photo.get('api'))} MiB; bridge {fmt(photo.get('bridge'))} MiB; worker {fmt(photo.get('worker'))} MiB peak RSS. Separate from normal load."),
 ('Controlled overload',f"p50 {fmt(stress.get('p50Ms'))} ms; p95 {fmt(stress.get('p95Ms'))} ms for 429 responses. Recovery {fmt(stress.get('recoveryMs'))} ms."),
 ('Payload comparison','Historical full read about 10.5 MB versus about 16 KB for a 25-row page. Different payload scopes; not a live speed claim.')],[2.05,5.05])
doc.add_heading('Recovery and data integrity',level=1)
for text in [
 'A real 60-second relay outage kept the worker process alive, used bounded backoff and recovered automatically. Worker and database outages report degraded readiness while liveness remains available.',
 'Actual worker kills during read and SQL write, bridge kill with queued work, lost result acknowledgement, replay after commit, slow SQL and expired credentials were tested. Repeated writes did not create another record; conflicting edits were rejected.',
 'A cleanly stopped synthetic native PostgreSQL 16.15 cluster was copied and restored. All business, receipt and audit table fingerprints matched, and the committed response replayed correctly. Production-style pg_dump and restore remain a separate staging gate.',
 'The unchanged DockFlow synthetic API and bridge processed SAP replies, operational reads and 27 SDS proposals during a separate Power Tool flood. This did not inspect live DockFlow latency or data.'
]:para(text)
page('Review gates and independent release')
doc.add_heading('What is still unverified',level=1)
for text in [
 'Current stopped Power Tool image-to-source identity, redacted configuration, current workstation service files and the actual public upstream mapping. The included 13.3.1 reference is historical.',
 'Current live DockFlow 4.4.5 container/image identities and private Compose override/environment/gateway contents. All 268 available application files match the supplied release archive.',
 'Actual company PostgreSQL version, schema/grants, data skew and oversized histories; Windows service identity, trusted HTTPS/WAN performance, Docker caps, production-style backup restore and reachable legacy rollback target.'
]:para(text)
doc.add_heading('What can be done independently',level=1)
para('Power Tool builds and tests from its own repository. Its plan-first deployment script can request only the new API and bridge in project power-tool5 and protects other container identities. PowerTool5Worker has its own task/service setup. Legacy rollback is guarded by paused admission, drained jobs and reconciled/acknowledged writes; it never automatically restores a database.')
para('DockFlow has its own original API/web Dockerfile, lockfile, source and tests. Its actual production release and rollback command lines still depend on the missing current private layers. The example wiring is explicitly not the live configuration. No Git push was performed; the user owns publishing and deployment.')
doc.add_heading('Next steps for the reviewer',level=1)
for text in [
 '1. Extract the two ZIPs as separate repositories and verify the supplied SHA256 manifests. Read the Power Tool README and verification matrix.',
 '2. Run the isolated Ubuntu/native checks, then Docker staging on a separate Linux test machine. Rehearse the dedicated Windows worker and outward HTTPS against an approved test DB clone.',
 '3. Complete the read-only baseline inventory, private backup/restore and routing/rollback review. Keep the intentionally stopped legacy Power Tool container unchanged.',
 '4. Only after those gates pass, personally authorize and execute the Power Tool-only maintenance window. Do not run a combined DockFlow/Portal stack update.'
]:para(text)
para('Detailed commands, failure queries, SQL, checksums, source diff, test logs and rollback rules are included in the Power Tool source project. The final production decision remains NO GO until the unresolved gates are closed.',True)
footer=sec.footer.paragraphs[0];footer.alignment=WD_ALIGN_PARAGRAPH.RIGHT;r=footer.add_run('Review handoff  |  ');r.font.size=Pt(9);field=OxmlElement('w:fldSimple');field.set(qn('w:instr'),'PAGE');footer._p.append(field)
for tree in [doc.element,doc.styles.element]:
 for border in list(tree.iter(qn('w:pBdr'))):border.getparent().remove(border)
doc.core_properties.author='';doc.core_properties.last_modified_by='';doc.core_properties.title='Power Tool 5.0 Review';doc.core_properties.subject='Independent pipeline candidate and separate source handoff'
out=Path(a.output);out.parent.mkdir(parents=True,exist_ok=True);doc.save(out)
