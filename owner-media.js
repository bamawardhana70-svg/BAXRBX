// owner-media.js: mesin media untuk bot Telegram owner (dimuat malas oleh owner-bot.js lewat import()).
// Berisi: Image to Mesh tanpa tampilan (hasil GLB), pembuat 6 sisi SkyBox dari panorama, script Command Bar SkyBox,
// dan pendeteksi isi file .rbxm / .rbxmx (Animasi atau Model). Algoritma mesh dan skybox disalin dari tool di situs
// (functions/_tools/image-to-mesh.js dan skybox-360.js) supaya hasil bot sama dengan hasil web.
const THREE_URL = "https://cdn.jsdelivr.net/npm/three@0.164.1/build/three.module.js";
let threePromise = null;
const loadThree = () => (threePromise || (threePromise = import(THREE_URL)));
const nextTick = () => new Promise((r) => setTimeout(r, 0));

/* ───────────── Image to Mesh (tanpa tampilan) ───────────── */
function model3DColorDistance(data,a,b) {
  const r=data[a]-data[b],g=data[a+1]-data[b+1],bl=data[a+2]-data[b+2];
  return Math.sqrt(r*r+g*g+bl*bl);
}
function removeModel3DBackground(context,width,height,tolerance) {
  const image=context.getImageData(0,0,width,height), data=image.data;
  const corners=[0,(width-1)*4,((height-1)*width)*4,(height*width-1)*4];
  if(corners.some(offset=>data[offset+3]<245)) return image;
  const background=[0,0,0];
  corners.forEach(offset=>{for(let c=0;c<3;c++) background[c]+=data[offset+c]/4});
  const near=corners.filter(offset=>{
    const r=data[offset]-background[0],g=data[offset+1]-background[1],b=data[offset+2]-background[2];
    return Math.sqrt(r*r+g*g+b*b)<=tolerance*1.8;
  }).length;
  if(near<3) return image;
  for(let offset=0;offset<data.length;offset+=4){
    if(data[offset+3]<245) continue;
    const r=data[offset]-background[0],g=data[offset+1]-background[1],b=data[offset+2]-background[2];
    if(Math.sqrt(r*r+g*g+b*b)<=tolerance) data[offset+3]=0;
  }
  return image;
}
function scanModel3DCanvas(canvas) {
  const context=canvas.getContext('2d',{willReadFrequently:true});
  const image=context.getImageData(0,0,canvas.width,canvas.height), data=image.data;
  let filled=0,boundary=0,minX=canvas.width,minY=canvas.height,maxX=-1,maxY=-1;
  const isSolid=(x,y)=>x>=0&&y>=0&&x<canvas.width&&y<canvas.height&&data[(y*canvas.width+x)*4+3]>=16;
  for(let y=0;y<canvas.height;y++) for(let x=0;x<canvas.width;x++) if(isSolid(x,y)){
    filled++;minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
    if(!isSolid(x,y-1)) boundary++;if(!isSolid(x+1,y)) boundary++;
    if(!isSolid(x,y+1)) boundary++;if(!isSolid(x-1,y)) boundary++;
  }
  return {context,image,filled,boundary,triangles:filled*4+boundary*2,minX,minY,maxX,maxY};
}
function prepareModel3DGrid(bitmap,removeBg,tolerance,budget) {
  const maxDimension=budget<=6000?320:budget<=12000?448:640;
  const scale=Math.min(4,maxDimension/Math.max(bitmap.width,bitmap.height));
  const source=document.createElement('canvas');
  source.width=Math.max(1,Math.round(bitmap.width*scale));source.height=Math.max(1,Math.round(bitmap.height*scale));
  let context=source.getContext('2d',{willReadFrequently:true});
  context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';context.drawImage(bitmap,0,0,source.width,source.height);
  if(removeBg) context.putImageData(removeModel3DBackground(context,source.width,source.height,tolerance),0,0);
  let scan=scanModel3DCanvas(source);
  if(!scan.filled) throw new Error('Siluet tidak ditemukan. Matikan hapus latar atau pilih gambar lain.');
  const crop=document.createElement('canvas');
  crop.width=scan.maxX-scan.minX+1;crop.height=scan.maxY-scan.minY+1;
  crop.getContext('2d',{willReadFrequently:true}).drawImage(source,scan.minX,scan.minY,crop.width,crop.height,0,0,crop.width,crop.height);
  const finalCanvas=crop,finalScan=scanModel3DCanvas(finalCanvas);
  if(!finalScan.filled) throw new Error('Gambar terlalu tipis untuk dibuat sebagai mesh.');
  const pixels=finalScan.image.data, mask=new Uint8Array(finalCanvas.width*finalCanvas.height);
  for(let i=0;i<mask.length;i++) mask[i]=pixels[i*4+3]>=16?1:0;
  return {width:finalCanvas.width,height:finalCanvas.height,pixels,mask,filled:finalScan.filled,triangles:finalScan.triangles};
}
function model3DContourArea(points) {
  let area=0;
  for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length];area+=a[0]*b[1]-b[0]*a[1]}
  return area/2;
}
function model3DPointInPolygon(point,polygon) {
  let inside=false;
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
    const a=polygon[i],b=polygon[j];
    if((a[1]>point[1])!==(b[1]>point[1])&&point[0]<(b[0]-a[0])*(point[1]-a[1])/(b[1]-a[1])+a[0]) inside=!inside;
  }
  return inside;
}
function simplifyModel3DContour(points) {
  return points.filter((point,index)=>{
    const prev=points[(index+points.length-1)%points.length],next=points[(index+1)%points.length];
    return Math.abs((point[0]-prev[0])*(next[1]-point[1])-(point[1]-prev[1])*(next[0]-point[0]))>1e-5;
  });
}
function simplifyModel3DClosedContour(points,tolerance) {
  const clean=simplifyModel3DContour(points);
  if(clean.length<9) return clean;
  let split=1,farthest=0;
  for(let i=1;i<clean.length;i++){
    const dx=clean[i][0]-clean[0][0],dy=clean[i][1]-clean[0][1],distance=dx*dx+dy*dy;
    if(distance>farthest){farthest=distance;split=i}
  }
  const reduce=contour=>{
    const keep=new Uint8Array(contour.length),stack=[[0,contour.length-1]],toleranceSquared=tolerance*tolerance;
    keep[0]=keep[contour.length-1]=1;
    while(stack.length){
      const [start,end]=stack.pop(),a=contour[start],b=contour[end];
      const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;
      let farIndex=-1,farDistance=toleranceSquared;
      for(let i=start+1;i<end;i++){
        const point=contour[i],t=length?Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/length)):0;
        const px=point[0]-(a[0]+dx*t),py=point[1]-(a[1]+dy*t),distance=px*px+py*py;
        if(distance>farDistance){farDistance=distance;farIndex=i}
      }
      if(farIndex>=0){keep[farIndex]=1;stack.push([start,farIndex],[farIndex,end])}
    }
    return contour.filter((point,index)=>keep[index]);
  };
  const left=reduce(clean.slice(0,split+1));
  const right=reduce(clean.slice(split).concat([clean[0]]));
  const result=left.concat(right.slice(1,-1));
  return result.length>=4?result:clean;
}
function smoothModel3DContour(points,amount,extra=0) {
  let result=simplifyModel3DContour(points);
  const iterations=Math.max(1,Math.min(4,Math.round(amount*1.6)));
  for(let pass=0;pass<iterations;pass++){
    const next=[];
    for(let i=0;i<result.length;i++){
      const a=result[i],b=result[(i+1)%result.length];
      next.push([a[0]*.75+b[0]*.25,a[1]*.75+b[1]*.25],[a[0]*.25+b[0]*.75,a[1]*.25+b[1]*.75]);
    }
    result=next;
  }
  return result.length>=4?simplifyModel3DClosedContour(result,.35+amount*.25+extra):simplifyModel3DContour(points);
}
function traceModel3DContours(grid) {
  const edges=[],outgoing=new Map(),width=grid.width,height=grid.height;
  const solid=(x,y)=>x>=0&&y>=0&&x<width&&y<height&&grid.mask[y*width+x];
  const key=(x,y)=>y*(width+1)+x;
  const add=(x1,y1,x2,y2,direction)=>{
    const edge={x:x1,y:y1,start:key(x1,y1),end:key(x2,y2),direction,used:false},index=edges.length;
    edges.push(edge);
    if(!outgoing.has(edge.start)) outgoing.set(edge.start,[]);
    outgoing.get(edge.start).push(index);
  };
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) if(solid(x,y)){
    if(!solid(x,y-1)) add(x,y,x+1,y,0);
    if(!solid(x+1,y)) add(x+1,y,x+1,y+1,1);
    if(!solid(x,y+1)) add(x+1,y+1,x,y+1,2);
    if(!solid(x-1,y)) add(x,y+1,x,y,3);
  }
  const loops=[];
  for(let first=0;first<edges.length;first++){
    if(edges[first].used) continue;
    const points=[],start=edges[first].start;
    let current=first,closed=false;
    for(let guard=0;guard<=edges.length;guard++){
      const edge=edges[current];if(edge.used) break;
      edge.used=true;points.push([edge.x,edge.y]);
      if(edge.end===start){closed=true;break}
      const candidates=(outgoing.get(edge.end)||[]).filter(index=>!edges[index].used);
      if(!candidates.length) break;
      const priority={1:0,0:1,3:2,2:3};
      candidates.sort((a,b)=>priority[(edges[a].direction-edge.direction+4)%4]-priority[(edges[b].direction-edge.direction+4)%4]);
      current=candidates[0];
    }
    const contour=simplifyModel3DContour(points);
    const area=contour.length>=4?model3DContourArea(contour):0;
    if(closed&&contour.length>=4&&Math.abs(area)>.5) loops.push({points:contour,area});
  }
  return loops;
}
const MODEL3D_LADDER=[
  {bevel:null,face:null,tol:0},
  {bevel:6,face:7,tol:.2},
  {bevel:4,face:10,tol:.4},
  {bevel:3,face:14,tol:.7},
  {bevel:2,face:20,tol:1.1},
  {bevel:2,face:32,tol:1.6},
  {bevel:1,face:64,tol:2.4},
  {bevel:1,face:1e9,tol:3.5},
  {bevel:0,face:1e9,tol:5}
];
let tune=MODEL3D_LADDER[0];
function buildModel3DGeometry(THREE,grid,P) {
  const loops=traceModel3DContours(grid),outers=loops.filter(loop=>loop.area>0).map(loop=>({...loop,holes:[]}));
  const holes=loops.filter(loop=>loop.area<0);
  for(const hole of holes){
    let parent=null;
    for(const outer of outers) if(model3DPointInPolygon(hole.points[0],outer.points)&&(!parent||Math.abs(outer.area)<Math.abs(parent.area))) parent=outer;
    if(parent) parent.holes.push(hole);
  }
  if(!outers.length) throw new Error('Tidak dapat menutup kontur gambar. Coba naikkan toleransi latar.');
  const size=P.size,unit=size/Math.max(grid.width,grid.height);
  const depth=P.depth,smoothness=P.smooth;
  const bevelThickness=Math.min(depth*.16,.18),bevelSize=unit*Math.min(1.25,.25+smoothness*.38);
  const partData=[];
  let vertexCount=0;
  const addPath=(path,points)=>{
    const smoothed=smoothModel3DContour(points,smoothness,tune.tol||0),first=smoothed[0];
    path.moveTo((first[0]-grid.width/2)*unit,(grid.height/2-first[1])*unit);
    for(let i=1;i<smoothed.length;i++) path.lineTo((smoothed[i][0]-grid.width/2)*unit,(grid.height/2-smoothed[i][1])*unit);
    path.closePath();
  };
  for(const outer of outers){
    const shape=new THREE.Shape();addPath(shape,outer.points);
    for(const hole of outer.holes){const path=new THREE.Path();addPath(path,hole.points);shape.holes.push(path)}
    const bevelSeg=tune.bevel==null?Math.max(8,Math.round(8+smoothness*4)):tune.bevel,bt=bevelSeg>0?bevelThickness:0;
    const geometry=new THREE.ExtrudeGeometry(shape,{depth:Math.max(.01,depth-2*bt),steps:1,bevelEnabled:bevelSeg>0,bevelSegments:Math.max(1,bevelSeg),bevelThickness,bevelSize});
    geometry.translate(0,0,-depth/2+bt);
    const positions=geometry.attributes.position.array.slice(),normals=geometry.attributes.normal.array.slice();
    partData.push({positions,normals,groups:geometry.groups.map(group=>({...group,start:group.start+vertexCount}))});
    vertexCount+=positions.length/3;geometry.dispose();
  }
  const positions=new Float32Array(vertexCount*3),normals=new Float32Array(vertexCount*3),groups=[];
  let offset=0;
  for(const part of partData){positions.set(part.positions,offset*3);normals.set(part.normals,offset*3);groups.push(...part.groups);offset+=part.positions.length/3}
  const sideNormalSums=new Map();
  for(const group of groups) if(group.materialIndex===1) for(let vertex=group.start;vertex<group.start+group.count;vertex++){
    const offset=vertex*3,key=`${Math.round(positions[offset]*1e5)},${Math.round(positions[offset+1]*1e5)},${Math.round(positions[offset+2]*1e5)}`;
    const sum=sideNormalSums.get(key)||[0,0,0];
    sum[0]+=normals[offset];sum[1]+=normals[offset+1];sum[2]+=normals[offset+2];sideNormalSums.set(key,sum);
  }
  for(const group of groups) if(group.materialIndex===1) for(let vertex=group.start;vertex<group.start+group.count;vertex++){
    const offset=vertex*3,key=`${Math.round(positions[offset]*1e5)},${Math.round(positions[offset+1]*1e5)},${Math.round(positions[offset+2]*1e5)}`,sum=sideNormalSums.get(key),length=Math.hypot(sum[0],sum[1],sum[2])||1;
    normals[offset]=sum[0]/length;normals[offset+1]=sum[1]/length;normals[offset+2]=sum[2]/length;
  }
  const densePositions=[],denseNormals=[],denseGroups=[];
  const faceMaxEdge=tune.face==null?(grid.width>=560?4:grid.width>=380?5:6):tune.face;
  const readVertex=index=>({position:[positions[index*3],positions[index*3+1],positions[index*3+2]],normal:[normals[index*3],normals[index*3+1],normals[index*3+2]]});
  const appendVertex=vertex=>{densePositions.push(...vertex.position);denseNormals.push(...vertex.normal)};
  const middle=(a,b)=>{
    const normal=a.normal.map((value,index)=>value+b.normal[index]),length=Math.hypot(...normal)||1;
    return {position:a.position.map((value,index)=>(value+b.position[index])/2),normal:normal.map(value=>value/length)};
  };
  const edgeLength=(a,b)=>Math.hypot((a.position[0]-b.position[0])/unit,(a.position[1]-b.position[1])/unit);
  const subdivide=(a,b,c,depth=0)=>{
    const ab=edgeLength(a,b),bc=edgeLength(b,c),ca=edgeLength(c,a),longest=Math.max(ab,bc,ca);
    if(longest<=faceMaxEdge||depth>=12){appendVertex(a);appendVertex(b);appendVertex(c);return}
    if(ab>=bc&&ab>=ca){const m=middle(a,b);subdivide(a,m,c,depth+1);subdivide(m,b,c,depth+1)}
    else if(bc>=ca){const m=middle(b,c);subdivide(b,m,a,depth+1);subdivide(m,c,a,depth+1)}
    else {const m=middle(c,a);subdivide(c,m,b,depth+1);subdivide(m,a,b,depth+1)}
  };
  for(const group of groups){
    const start=densePositions.length/3;
    for(let vertex=group.start;vertex<group.start+group.count;vertex+=3){
      const a=readVertex(vertex),b=readVertex(vertex+1),c=readVertex(vertex+2);
      if(group.materialIndex===0) subdivide(a,b,c);
      else {appendVertex(a);appendVertex(b);appendVertex(c)}
    }
    const count=densePositions.length/3-start;
    if(count) denseGroups.push({start,count,materialIndex:group.materialIndex});
  }
  const finalPositions=new Float32Array(densePositions),finalNormals=new Float32Array(denseNormals),geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(finalPositions,3));
  geometry.setAttribute('normal',new THREE.BufferAttribute(finalNormals,3));
  denseGroups.forEach(group=>geometry.addGroup(group.start,group.count,group.materialIndex));
  geometry.computeBoundingSphere();
  return {geometry,positions:finalPositions,normals:finalNormals,groups:denseGroups};
}

function countTriangles(built) { return built.groups.reduce((sum,group)=>sum+group.count/3,0); }
/* Cari langkah paling detail yang masih muat di target segitiga (pencarian biner pada tangga). */
function optimizeGeometry(THREE,grid,target,P) {
  const cache=new Map();
  const attempt=step=>{
    if(!cache.has(step)){tune=MODEL3D_LADDER[step];const built=buildModel3DGeometry(THREE,grid,P);cache.set(step,{step,built,triangles:countTriangles(built)})}
    return cache.get(step);
  };
  let lo=0,hi=MODEL3D_LADDER.length-1,pick=attempt(0),over=false;
  if(pick.triangles>target){
    const last=attempt(hi);
    if(last.triangles>target){pick=last;over=true}
    else{
      while(hi-lo>1){const mid=(lo+hi)>>1;if(attempt(mid).triangles<=target) hi=mid;else lo=mid}
      pick=attempt(hi);
    }
  }
  for(const entry of cache.values()) if(entry!==pick) entry.built.geometry?.dispose?.();
  tune=MODEL3D_LADDER[pick.step];
  return {built:pick.built,step:pick.step,triangles:pick.triangles,over};
}
function glbFrom(gltf, bin) {
  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const jl = (json.length + 3) & ~3, bl = (bin.byteLength + 3) & ~3;
  const total = 12 + 8 + jl + 8 + bl;
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4E4F534A, true);
  out.set(json, 20); out.fill(0x20, 20 + json.length, 20 + jl);
  const bo = 20 + jl;
  dv.setUint32(bo, bl, true); dv.setUint32(bo + 4, 0x004E4942, true);
  out.set(new Uint8Array(bin), bo + 8);
  return out;
}
// Mesh putih polos satu material (mode Optimasi Roblox di tool web), dikemas sebagai satu file .glb.
function createGLB(data, base) {
  const vertexCount=data.positions.length/3;
  const indexType=vertexCount<=65535?Uint16Array:Uint32Array,indexComponent=indexType===Uint16Array?5123:5125;
  const values=[];
  for(const group of data.groups) for(let i=group.start;i<group.start+group.count;i++) values.push(i);
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<data.positions.length;i+=3) for(let axis=0;axis<3;axis++){min[axis]=Math.min(min[axis],data.positions[i+axis]);max[axis]=Math.max(max[axis],data.positions[i+axis])}
  let minIndex=values[0]||0,maxIndex=values[0]||0;
  for(let i=1;i<values.length;i++){minIndex=Math.min(minIndex,values[i]);maxIndex=Math.max(maxIndex,values[i])}
  const plans=[
    {array:data.positions,target:34962,componentType:5126,type:'VEC3',count:vertexCount,min,max},
    {array:data.normals,target:34962,componentType:5126,type:'VEC3',count:vertexCount},
    {array:new indexType(values),target:34963,componentType:indexComponent,type:'SCALAR',count:values.length,min:[minIndex],max:[maxIndex]}
  ];
  let byteLength=0;
  for(const plan of plans){byteLength=(byteLength+3)&~3;plan.byteOffset=byteLength;plan.byteLength=plan.array.byteLength;byteLength+=plan.byteLength}
  const binary=new ArrayBuffer(byteLength),bufferViews=[],accessors=[];
  plans.forEach((plan,index)=>{
    new Uint8Array(binary,plan.byteOffset,plan.byteLength).set(new Uint8Array(plan.array.buffer,plan.array.byteOffset,plan.byteLength));
    bufferViews.push({buffer:0,byteOffset:plan.byteOffset,byteLength:plan.byteLength,target:plan.target});
    const accessor={bufferView:index,componentType:plan.componentType,count:plan.count,type:plan.type};
    if(plan.min) accessor.min=plan.min;
    if(plan.max) accessor.max=plan.max;
    accessors.push(accessor);
  });
  const gltf={asset:{version:'2.0',generator:'BAXDEV Bot Image to Mesh'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name:base}],
    meshes:[{name:base,primitives:[{attributes:{POSITION:0,NORMAL:1},indices:2,material:0,mode:4}]}],
    materials:[{name:'White mesh',pbrMetallicRoughness:{baseColorFactor:[1,1,1,1],metallicFactor:0,roughnessFactor:1},doubleSided:true}],
    buffers:[{byteLength}],bufferViews,accessors};
  return glbFrom(gltf, binary);
}
// blob gambar (PNG/JPG/WebP) -> { blob (GLB), triangles, width, height, over }
export async function makeMeshGlb(imageBlob, name, opts) {
  const o = Object.assign({ removeBg: true, tolerance: 48, budget: 12000, target: 10000, size: 6, depth: 1, smooth: 1.6 }, opts || {});
  const THREE = await loadThree();
  let bitmap;
  try { bitmap = await createImageBitmap(imageBlob); }
  catch (e) { throw new Error('Gambar tidak bisa dibaca. Pakai PNG, JPG, atau WebP.'); }
  try {
    if(bitmap.width>10000||bitmap.height>10000||bitmap.width*bitmap.height>40000000) throw new Error('Resolusi gambar terlalu besar. Gunakan gambar maksimal 40 megapiksel.');
    const grid = prepareModel3DGrid(bitmap, o.removeBg, o.tolerance, o.budget);
    await nextTick();
    const res = optimizeGeometry(THREE, grid, o.target, { size: o.size, depth: o.depth, smooth: o.smooth });
    const data = { positions: res.built.positions, normals: res.built.normals, groups: res.built.groups };
    const base = String(name || 'Mesh').normalize('NFKD').replace(/[^a-zA-Z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0,48) || 'Mesh';
    const glb = createGLB(data, base);
    res.built.geometry?.dispose?.();
    return { blob: new Blob([glb], { type: 'model/gltf-binary' }), triangles: Math.round(res.triangles), width: grid.width, height: grid.height, over: res.over };
  } finally { try { bitmap.close(); } catch (e) { /* abaikan */ } }
}

/* ───────────── SkyBox 360: panorama -> 6 sisi PNG ───────────── */
const SKYBOX_FACE_DEFS = [
  {key:'Front',  normal:[0,0,-1], right:[1,0,0],  up:[0,1,0]},
  {key:'Back',   normal:[0,0,1],  right:[-1,0,0], up:[0,1,0]},
  {key:'Left',   normal:[1,0,0],  right:[0,0,1],  up:[0,1,0]},
  {key:'Right',  normal:[-1,0,0], right:[0,0,-1], up:[0,1,0]},
  {key:'Top',    normal:[0,1,0],  right:[0,0,-1], up:[1,0,0]},
  {key:'Bottom', normal:[0,-1,0], right:[0,0,-1], up:[-1,0,0]}
];
function samplePanoramaInto(src, width, height, dx, dy, dz, dst, o) {
  const length = Math.hypot(dx, dy, dz);
  const longitude = Math.atan2(dx / length, -dz / length);
  const latitude = Math.asin(Math.max(-1, Math.min(1, dy / length)));
  const x = ((longitude / (Math.PI * 2) + .5) * width - .5 + width) % width;
  const y = Math.max(0, Math.min(height - 1, (.5 - latitude / Math.PI) * height - .5));
  const x0 = Math.floor(x), x1 = (x0 + 1) % width;
  const y0 = Math.floor(y), y1 = Math.min(height - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const i00 = (y0 * width + x0) * 4, i01 = (y0 * width + x1) * 4;
  const i10 = (y1 * width + x0) * 4, i11 = (y1 * width + x1) * 4;
  for (let c = 0; c < 4; c++) {
    const a = src[i00 + c], b = src[i01 + c], cc = src[i10 + c], d = src[i11 + c];
    dst[o + c] = (a + (b - a) * fx) * (1 - fy) + (cc + (d - cc) * fx) * fy;
  }
}
export const SKY_KEYS = SKYBOX_FACE_DEFS.map((f) => f.key);
// panorama equirectangular (disarankan 2:1) -> [{ key, blob }] untuk Front, Back, Left, Right, Top, Bottom
export async function makeSkyFaces(imageBlob, size, onProgress) {
  size = [256, 512, 1024].indexOf(size) > -1 ? size : 1024;
  let bitmap;
  try { bitmap = await createImageBitmap(imageBlob); }
  catch (e) { throw new Error('Gambar tidak bisa dibaca. Pakai PNG, JPG, atau WebP.'); }
  if (bitmap.width < 64 || bitmap.height < 32) { try { bitmap.close(); } catch (e) { /* abaikan */ } throw new Error('Panorama terlalu kecil.'); }
  // Panorama sangat besar diperkecil ke 4096 lebar (cukup untuk sisi 1024) supaya hemat memori di HP.
  const k = Math.min(1, 4096 / bitmap.width);
  const sw = Math.max(2, Math.round(bitmap.width * k)), sh = Math.max(2, Math.round(bitmap.height * k));
  const sc = document.createElement('canvas'); sc.width = sw; sc.height = sh;
  const sctx = sc.getContext('2d', { willReadFrequently: true });
  sctx.imageSmoothingEnabled = true; sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(bitmap, 0, 0, sw, sh);
  try { bitmap.close(); } catch (e) { /* abaikan */ }
  const source = sctx.getImageData(0, 0, sw, sh).data;
  const fc = document.createElement('canvas'); fc.width = size; fc.height = size;
  const fctx = fc.getContext('2d');
  const out = [];
  for (let index = 0; index < SKYBOX_FACE_DEFS.length; index++) {
    const face = SKYBOX_FACE_DEFS[index];
    const [nx, ny, nz] = face.normal, [rx, ry, rz] = face.right, [ux, uy, uz] = face.up;
    const pixels = fctx.createImageData(size, size);
    // Tepi tiap sisi memakai sampel yang sama persis agar sambungan kubus tidak terlihat.
    for (let y = 0; y < size; y++) {
      const v = y === 0 ? -1 : y === size - 1 ? 1 : 2 * (y + .5) / size - 1;
      for (let x = 0; x < size; x++) {
        const s = x === 0 ? -1 : x === size - 1 ? 1 : 2 * (x + .5) / size - 1;
        samplePanoramaInto(source, sw, sh, nx + s * rx - v * ux, ny + s * ry - v * uy, nz + s * rz - v * uz, pixels.data, (y * size + x) * 4);
      }
      if ((y & 127) === 127) { if (onProgress) onProgress(index, y / size); await nextTick(); }
    }
    fctx.putImageData(pixels, 0, 0);
    const blob = await new Promise((res) => fc.toBlob(res, 'image/png'));
    if (!blob) throw new Error('PNG ' + face.key + ' gagal dibuat.');
    out.push({ key: face.key, blob });
    if (onProgress) onProgress(index + 1, 0);
    await nextTick();
  }
  return out;
}
// ids: { Front, Back, Left, Right, Top, Bottom } -> teks script Command Bar Roblox Studio
export function skyScript(ids) {
  const id = (key) => String((ids && ids[key]) || '').replace(/\D/g, '');
  return `-- SkyBox 360°
-- Jalankan di Roblox Studio: View > Command Bar
-- Mengganti ID tekstur pada Sky yang sudah ada di Lighting. Tidak ada Sky yang dihapus.
-- Kalau Lighting belum punya Sky, satu Sky baru dibuat.
local Lighting = game:GetService("Lighting")
local InsertService = game:GetService("InsertService")
local ChangeHistoryService = game:GetService("ChangeHistoryService")

local FACES = {
    SkyboxFt = "${id('Front')}",
    SkyboxBk = "${id('Back')}",
    SkyboxLf = "${id('Left')}",
    SkyboxRt = "${id('Right')}",
    SkyboxUp = "${id('Top')}",
    SkyboxDn = "${id('Bottom')}",
}

-- Aset yang diupload sebagai Decal punya ID gambar sendiri. Ambil ID gambarnya supaya Sky pasti tampil.
-- Kalau gagal diambil, pakai ID apa adanya.
local function resolve(assetId)
    local fallback = "rbxassetid://" .. assetId
    local ok, texture = pcall(function()
        local model = InsertService:LoadAsset(tonumber(assetId))
        local decal = model:FindFirstChildWhichIsA("Decal", true)
        local result = decal and decal.Texture or ""
        model:Destroy()
        return result
    end)
    if ok and type(texture) == "string" and texture ~= "" then
        return texture
    end
    return fallback
end

local textures = {}
for prop, assetId in pairs(FACES) do
    if assetId == "" then
        error("ID untuk " .. prop .. " kosong. Publish ulang SkyBox dulu. Tidak ada yang diubah.")
    end
    textures[prop] = resolve(assetId)
end

pcall(function() ChangeHistoryService:SetWaypoint("Sebelum ganti SkyBox") end)

local skies = {}
for _, child in ipairs(Lighting:GetChildren()) do
    if child:IsA("Sky") then
        table.insert(skies, child)
    end
end

if #skies == 0 then
    local sky = Instance.new("Sky")
    sky.Name = "CustomSkybox"
    sky.Parent = Lighting
    table.insert(skies, sky)
end

for _, sky in ipairs(skies) do
    for prop, url in pairs(textures) do
        sky[prop] = url
    end
end

pcall(function() ChangeHistoryService:SetWaypoint("SkyBox 360") end)

print("SkyBox diperbarui pada " .. #skies .. " Sky di Lighting")
for prop, url in pairs(textures) do
    print(prop .. ": " .. url)
end`;
}

/* ───────────── Deteksi file Roblox (.rbxm / .rbxmx): Animasi atau Model ───────────── */
// Blok LZ4 (dipakai chunk file .rbxm biner).
function lz4Block(src, outLen) {
  const out = new Uint8Array(outLen);
  let si = 0, di = 0;
  while (si < src.length) {
    const token = src[si++];
    let lit = token >> 4;
    if (lit === 15) { let b; do { b = src[si++]; lit += b; } while (b === 255 && si < src.length); }
    if (si + lit > src.length || di + lit > outLen) throw new Error('lz4');
    for (let i = 0; i < lit; i++) out[di++] = src[si++];
    if (si >= src.length) break;
    const off = src[si] | (src[si + 1] << 8); si += 2;
    if (!off || off > di) throw new Error('lz4');
    let ml = token & 15;
    if (ml === 15) { let b; do { b = src[si++]; ml += b; } while (b === 255 && si < src.length); }
    ml += 4;
    if (di + ml > outLen) throw new Error('lz4');
    let ref = di - off;
    for (let i = 0; i < ml; i++) out[di++] = out[ref++];
  }
  return out;
}
function binaryClasses(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const classes = new Set();
  let p = 32;   // header: 8 magic + 6 + versi 2 + jumlah kelas 4 + jumlah instance 4 + 8 cadangan
  const td = new TextDecoder('latin1');
  while (p + 16 <= bytes.length) {
    const name = td.decode(bytes.subarray(p, p + 4));
    const clen = dv.getUint32(p + 4, true), ulen = dv.getUint32(p + 8, true);
    p += 16;
    const size = clen ? clen : ulen;
    if (p + size > bytes.length) break;
    if (name === 'INST') {
      const raw = bytes.subarray(p, p + size);
      const data = clen ? lz4Block(raw, ulen) : raw;
      if (data.length >= 8) {
        const dd = new DataView(data.buffer, data.byteOffset, data.byteLength);
        const n = dd.getUint32(4, true);
        if (8 + n <= data.length) classes.add(td.decode(data.subarray(8, 8 + n)));
      }
    }
    if (name === 'END\0') break;
    p += size;
  }
  return classes;
}
// Balikan: { ok, format: 'biner'|'xml', type: 'Animation'|'Model', classes: [...] } atau { ok:false, reason }
export function detectRbx(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 256));
  let classes = null, format = '';
  if (head.indexOf('<roblox!') === 0) {
    format = 'biner';
    try { classes = binaryClasses(bytes); }
    catch (e) { classes = null; }
    if (!classes || !classes.size) {
      // Cadangan: cari nama kelas langsung di isi file (chunk tidak terkompres).
      const all = new TextDecoder('latin1').decode(bytes);
      classes = new Set(['KeyframeSequence', 'CurveAnimation'].filter((c) => all.indexOf(c) > -1));
    }
  } else if (head.indexOf('<roblox') > -1) {
    format = 'xml';
    const text = new TextDecoder('utf-8').decode(bytes);
    classes = new Set();
    const re = /<Item class="([A-Za-z0-9_]+)"/g;
    let m;
    while ((m = re.exec(text))) classes.add(m[1]);
  } else return { ok: false, reason: 'Isi file bukan file Roblox (.rbxm atau .rbxmx) yang valid.' };
  const anim = classes.has('KeyframeSequence') || classes.has('CurveAnimation');
  return { ok: true, format, type: anim ? 'Animation' : 'Model', classes: Array.from(classes).slice(0, 12) };
}
