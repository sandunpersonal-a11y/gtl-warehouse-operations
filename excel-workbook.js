async function readPayrollWorkbook(file,sheetName,allSheets=false){
  if(!window.JSZip)throw new Error('Excel reader is unavailable. Check that jszip.min.js was deployed.');
  const zip=await JSZip.loadAsync(await file.arrayBuffer());
  const elements=(root,name)=>Array.from(root.getElementsByTagNameNS('*',name));
  async function xml(path){
    const entry=zip.file(path);
    if(!entry)throw new Error('Missing Excel workbook component '+path+'.');
    const document=new DOMParser().parseFromString(await entry.async('string'),'application/xml');
    if(elements(document,'parsererror').length)throw new Error('Invalid Excel workbook component '+path+'.');
    return document;
  }
  const workbook=await xml('xl/workbook.xml');
  const relations=await xml('xl/_rels/workbook.xml.rels');
  const available=elements(workbook,'sheet');
  const sheets=sheetName?available.filter(sheet=>sheet.getAttribute('name')===sheetName):allSheets?available:available.slice(0,2);
  if(sheetName&&!sheets.length)throw new Error('Missing Excel sheet '+sheetName+'.');
  if(!sheetName&&!allSheets&&sheets.length!==2)throw new Error('Include both payroll tabs as the first two tabs.');
  const relationshipById=new Map(elements(relations,'Relationship').map(item=>[item.getAttribute('Id'),item]));
  const stringValue=node=>elements(node,'t').filter(text=>text.parentNode.localName!=='rPh').map(text=>text.textContent).join('');
  const strings=zip.file('xl/sharedStrings.xml')?elements(await xml('xl/sharedStrings.xml'),'si').map(stringValue):[];
  const tables=[];
  for(const sheet of sheets){
    const name=sheet.getAttribute('name');
    const id=Array.from(sheet.attributes).find(attribute=>attribute.localName==='id')?.value;
    const relationship=relationshipById.get(id);
    if(!relationship?.getAttribute('Type')?.endsWith('/worksheet')||relationship.getAttribute('TargetMode')==='External'){
      throw new Error(name+' is not a payroll worksheet.');
    }
    const target=relationship.getAttribute('Target');
    if(!target)throw new Error('Missing worksheet path for '+name+'.');
    const path=new URL(target,'https://workbook.invalid/xl/workbook.xml').pathname.slice(1);
    const data=await xml(path);
    const rows=[];
    for(const row of elements(data,'row')){
      const position=Number(row.getAttribute('r'))||rows.length+1;
      if(position<1||position>1048576)throw new Error('Invalid worksheet row in '+name+'.');
      const values=[];
      for(const cell of elements(row,'c')){
        const reference=cell.getAttribute('r')?.match(/^([A-Z]{1,3})\d+$/);
        const col=reference?[...reference[1]].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1:values.length;
        const raw=elements(cell,'v')[0]?.textContent;
        const type=cell.getAttribute('t');
        values[col]=type==='inlineStr'?stringValue(cell):
          type==='s'?strings[Number(raw)]:
          raw??(elements(cell,'f').length?'#NO_CACHED_VALUE':'');
      }
      rows[position-1]=Array.from(values,value=>value??'');
    }
    tables.push({name:file.name+' / '+name,rows:Array.from(rows,row=>row??[])});
  }
  return tables;
}

async function writePayrollWorkbook(sheets){
  const zip=new JSZip();
  const ns='http://schemas.openxmlformats.org';
  const rel=ns+'/officeDocument/2006/relationships';
  const content='application/vnd.openxmlformats-officedocument.spreadsheetml';
  const xml=value=>String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));
  const relationships=items=>`<Relationships xmlns="${ns}/package/2006/relationships">${items.map(([id,type,target])=>`<Relationship Id="${id}" Type="${rel}/${type}" Target="${target}"/>`).join('')}</Relationships>`;
  zip.file('[Content_Types].xml',`<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${content}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${content}.styles+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="${content}.worksheet+xml"/>`).join('')}</Types>`);
  zip.file('_rels/.rels',relationships([['rId1','officeDocument','xl/workbook.xml']]));
  zip.file('xl/workbook.xml',`<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${rel}"><sheets>${sheets.map(([name],i)=>`<sheet name="${xml(name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`);
  const sheetLinks=sheets.map((_,i)=>[`rId${i+1}`,'worksheet',`worksheets/sheet${i+1}.xml`]);
  sheetLinks.push([`rId${sheets.length+1}`,'styles','styles.xml']);
  zip.file('xl/_rels/workbook.xml.rels',relationships(sheetLinks));
  zip.file('xl/styles.xml',`<styleSheet xmlns="${ns}/spreadsheetml/2006/main">
    <fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts>
    <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF142844"/><bgColor indexed="64"/></patternFill></fill></fills>
    <borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>
    <cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" fillId="2" applyFont="1" applyFill="1"/></cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  </styleSheet>`);
  sheets.forEach(([,rows],i)=>{
    const body=rows.map((row,j)=>`<row r="${j+1}">${row.map((cell,k)=>{
      if(cell==null)return '';
      const address=String.fromCharCode(65+k)+(j+1);
      const style=j===0?' s="1"':'';
      return Number.isFinite(cell)?`<c r="${address}"${style}><v>${cell}</v></c>`:`<c r="${address}"${style} t="inlineStr"><is><t xml:space="preserve">${xml(cell)}</t></is></c>`;
    }).join('')}</row>`).join('');
    zip.file(`xl/worksheets/sheet${i+1}.xml`,`<worksheet xmlns="${ns}/spreadsheetml/2006/main"><cols><col min="1" max="14" width="22" customWidth="1"/></cols><sheetData>${body}</sheetData></worksheet>`);
  });
  return zip.generateAsync({type:'blob',compression:'DEFLATE',mimeType:content+'.sheet'});
}
