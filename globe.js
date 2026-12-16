// Flightyear. Coordinates and distances are in Earth radii, time in seconds.
// Scene projection is shared by the WebGL sphere, 2D fallback and the overlays.
(() => {
  'use strict';
  const W=720, H=1280, lens=1130, mid=672;
  const {sin,cos,abs,sqrt,min,max,PI,acos,atan2}=Math, rad=PI/180;
  const clamp=(x,a=0,b=1)=>max(a,min(b,x));
  const ease=t=>(t=clamp(t),t*t*(3-2*t));
  const step=(a,b,x)=>ease((x-a)/(b-a));
  const mix=(a,b,t)=>a+(b-a)*t;
  const tilt=distance=>mix(.775,.45,step(.23,1.56,distance));
  const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
  const mul=(a,k)=>[a[0]*k,a[1]*k,a[2]*k];
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const unit=a=>mul(a,1/(sqrt(dot(a,a))||1));
  const turn=(p,n,a)=>add(add(mul(p,cos(a)),mul(cross(n,p),sin(a))),mul(n,dot(p,n)*(1-cos(a))));
  const point=(lat,lon)=>[cos(lat*rad)*cos(lon*rad),cos(lat*rad)*sin(lon*rad),sin(lat*rad)];
  const east=lon=>[-sin(lon*rad),cos(lon*rad),0];

  // Parallel transport through high latitudes avoids a camera flip at the poles.
  function geodesic(a,b,rightA,rightB) {
    const n=cross(a,b), axis=dot(n,n)<1e-16?unit(cross(a,rightA)):unit(n);
    const angle=acos(clamp(dot(a,b),-1,1));
    const end=turn(rightA,axis,angle);
    const roll=atan2(dot(cross(end,rightB),b),dot(end,rightB));
    const at=t=>turn(a,axis,angle*t);
    return {angle,axis,at,orient(t){
      const center=at(t);
      return [center,turn(turn(rightA,axis,angle*t),center,roll*ease(t))];
    }};
  }

  function camera([center,right],distance,pitch,heading=0) {
    if(heading) right=turn(right,center,heading);
    const north=cross(center,right);
    const up=add(mul(north,cos(pitch)),mul(center,sin(pitch)));
    const look=add(mul(north,sin(pitch)),mul(center,-cos(pitch)));
    const eye=add(center,mul(look,-distance));
    // Angular horizon including the extra height of lines over the Earth's surface.
    const horizon=sqrt(dot(eye,eye)-1);
    return {eye,look,right,up,project(p){
      const d=add(p,mul(eye,-1)), depth=dot(d,look);
      if(depth<.01||sqrt(dot(d,d))>horizon+sqrt(max(0,dot(p,p)-1))+.0001) return null;
      return {x:W/2+lens*dot(d,right)/depth,y:mid-lens*dot(d,up)/depth,depth};
    }};
  }

  function layer(w,h) {
    const canvas=document.createElement('canvas');
    canvas.width=w; canvas.height=h;
    return canvas;
  }

  // Analytic ray-sphere intersection, with a soft scattering rim near the horizon.
  function makeGPU(img) {
    const canvas=layer(W,H);
    const gl=canvas.getContext('webgl',{alpha:false,depth:false,antialias:false,preserveDrawingBuffer:true});
    if(!gl) return null;
    const program=gl.createProgram();
    const shader=(type,src)=>{
      const s=gl.createShader(type);
      gl.shaderSource(s,src);
      gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(program,s);
      gl.deleteShader(s);
    };
    shader(gl.VERTEX_SHADER,`
      attribute vec2 xy;
      void main() { gl_Position=vec4(xy,0.,1.); }
    `);
    shader(gl.FRAGMENT_SHADER,`
      precision highp float;
      uniform vec3 eye,look,right,up;
      uniform sampler2D earth;
      uniform vec3 view;
      void main() {
        vec2 xy=(gl_FragCoord.xy-view.xy)/view.z;
        vec3 ray=normalize(look+xy.x*right+xy.y*up);
        float t=dot(-eye,ray);
        float disc=t*t+1.-dot(eye,eye);
        vec3 color;
        if(disc>0. && t>0.) {
          float mu=sqrt(disc);
          vec3 p=normalize(eye+ray*(t-mu));
          vec2 uv=vec2(.5+atan(p.y,p.x)*.159154943,.5-asin(clamp(p.z,-1.,1.))*.318309886);
          vec3 tex=texture2D(earth,uv).rgb;
          // Reproject the longitude seam for correct filtering over the Pacific.
          if(uv.x<.003 || uv.x>.997) tex=texture2D(earth,uv,-10.).rgb;
          float sea=smoothstep(.03,.22,tex.b-tex.r);
          vec3 water=tex*vec3(.69,1.04,1.03)+vec3(.004,.02,.046);
          vec3 land=tex*vec3(1.07,1.12,1.09)+vec3(.012,.026,.041);
          float light=.964-.13*dot(p,right)+.045*dot(p,up);
          color=mix(land,water,sea)*light;
          float rim=1.-mu;
          color=mix(color,vec3(.16,.36,.64),.38*rim*rim);
          color+=vec3(.27,.43,.58)*pow(rim,10.);
        } else {
          float h=max(0.,-disc);
          color=vec3(.016,.039,.085)+vec3(.010,.042,.083)*smoothstep(-.3,.42,xy.y);
          color+=vec3(.055,.14,.30)*exp(-23.*h)+vec3(.22,.40,.58)*exp(-144.*h);
          vec2 v=gl_FragCoord.xy;
          float star=fract(52.982*fract(dot(floor(v),vec2(.06711056,.00583715))));
          color+=step(.99936,star)*.34*smoothstep(.02,.42,h);
        }
        color*=1.-.43*dot(xy,xy);
        gl_FragColor=vec4(color,1.);
      }
    `);
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    const attr=gl.getAttribLocation(program,'xy');
    gl.enableVertexAttribArray(attr);
    gl.vertexAttribPointer(attr,2,gl.FLOAT,false,0,0);
    const loc=k=>gl.getUniformLocation(program,k);
    gl.uniform3f(loc('view'),W/2,H-mid,lens);
    const uniforms=['eye','look','right','up'].map(k=>[k,loc(k)]);
    const limit=Math.min(4096,gl.getParameter(gl.MAX_TEXTURE_SIZE));
    let src=img;
    if((img.naturalWidth||img.width)!==limit||(img.naturalHeight||img.height)!==limit/2){
      src=layer(limit,limit/2);
      src.getContext('2d').drawImage(img,0,0,limit,limit/2);
    }
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,src);
    gl.generateMipmap(gl.TEXTURE_2D);
    if(gl.getError()!==gl.NO_ERROR) return null;
    return (ctx,cam)=>{
      if(gl.isContextLost()) return false;
      for(const [key,spot] of uniforms) gl.uniform3fv(spot,cam[key]);
      gl.drawArrays(gl.TRIANGLES,0,3);
      ctx.drawImage(canvas,0,0,W,H);
      return true;
    };
  }

  // Software projection for devices without usable WebGL.
  function makeCPU(img) {
    const tex=layer(2048,1024).getContext('2d',{willReadFrequently:true});
    tex.drawImage(img,0,0,2048,1024);
    const map=tex.getImageData(0,0,2048,1024).data;
    const w=W/2,h=H/2;
    const screen=layer(w,h).getContext('2d'), frame=screen.createImageData(w,h);
    const pixels=frame.data;
    return (ctx,{eye,look,right,up})=>{
      const k=dot(eye,eye)-1;
      for(let y=0,i=0;y<h;y++){
        const row=add(look,mul(up,(mid-y*2-1)/lens));
        for(let x=0;x<w;x++,i+=4) {
          const a=(x*2+1-W/2)/lens;
          const dx=row[0]+a*right[0], dy=row[1]+a*right[1], dz=row[2]+a*right[2];
          const b=-(dx*eye[0]+dy*eye[1]+dz*eye[2]), q=dx*dx+dy*dy+dz*dz, disc=b*b-q*k;
          if(disc<=0||b<0){
            const fog=Math.exp(disc*58);
            pixels[i]=5+61*fog; pixels[i+1]=15+133*fog; pixels[i+2]=33+201*fog;
          } else {
            const t=(b-sqrt(disc))/q;
            const u=1024+1024*atan2(eye[1]+dy*t,eye[0]+dx*t)/PI;
            const v=512-1024*Math.asin(clamp(eye[2]+dz*t,-1,1))/PI;
            const j=4*((u&2047)+2048*min(1022,v|0));
            const u2=(u&2047)===2047?j-8188:j+4;
            const du=u-(u|0),dv=v-(v|0);
            const haze=(1-sqrt(disc/q))**2;
            for(let ch=0;ch<3;ch++){
              const top=mix(map[j+ch],map[u2+ch],du);
              const bottom=mix(map[j+8192+ch],map[u2+8192+ch],du);
              pixels[i+ch]=mix(top,bottom,dv)*(1.08+ch*.04)+4+ch*6+(20+ch*61)*haze;
            }
          }
          pixels[i+3]=255;
        }
      }
      screen.putImageData(frame,0,0);
      ctx.drawImage(screen.canvas,0,0,W,H);
    };
  }

  const planeBody=new Path2D('M0 -36 C2 -36 5 -31 5 -24 L5 13 C5 21 2 34 0 36 C-2 34 -5 21 -5 13 L-5 -24 C-5 -31 -2 -36 0 -36Z');
  const wing=new Path2D('M2 -13 Q5 -12 9 -9 L29 4 Q31 5 32 8 L32 11 L30 10 L12 5 Q8 4 3 7 Z M1 21 L12 29 Q13 30 13 33 L2 30 Z');
  const nacelle=new Path2D('M10 -10 Q10 -12 13 -12 Q16 -12 16 -10 L15 0 L11 0Z');
  const glass=new Path2D('M.4 -31 L2.6 -30 L3.5 -27 L.4 -28.6 Z');
  function aircraft(ctx,x,y,angle,scale,bank=0) {
    ctx.save();
    ctx.translate(x,y); ctx.rotate(angle); ctx.scale(scale,scale);
    const small=scale<.6, roll=small?0:clamp(bank,-1,1);
    const span=1-.1*roll*roll;

    // Cast a single soft silhouette beneath the paint.
    ctx.shadowColor='rgba(0,12,38,.82)';
    ctx.shadowBlur=scale*7; ctx.shadowOffsetY=scale*3;
    ctx.fillStyle='#fff'; ctx.fill(planeBody);
    for(const side of [-1,1]){
      ctx.save(); ctx.scale(side*span,1);
      ctx.fill(wing); ctx.fill(nacelle);
      ctx.restore();
    }
    ctx.shadowColor='transparent';
    for(const side of [-1,1]){
      ctx.save(); ctx.scale(side*span,1);
      const bright=side*roll<.25;
      ctx.fillStyle=small?'#fff':'#dceafb'; ctx.fill(nacelle);
      if(!small){
        ctx.fillStyle='#fff'; ctx.fillRect(10.6,-10,2.4,8);
        ctx.fillStyle='#89a2c1'; ctx.fillRect(10.7,-11,4.6,1);
      }
      ctx.fillStyle=bright?'#feffff':'#d6e6f8'; ctx.fill(wing);
      if(!small){
        ctx.lineWidth=1.2; ctx.lineCap='round';
        ctx.strokeStyle=bright?'#d2e2f4':'#aec9e1';
        ctx.beginPath(); ctx.moveTo(6,4.7); ctx.lineTo(12,4.4); ctx.lineTo(30,9.4); ctx.stroke();
        ctx.strokeStyle='#fff';
        ctx.beginPath(); ctx.moveTo(6,-10.2); ctx.lineTo(29,4.9); ctx.stroke();
      }
      ctx.restore();
    }
    if(!small){
      const paint=ctx.createLinearGradient(-5,0,5,0);
      paint.addColorStop(0,'#bbd3ed');
      paint.addColorStop(.28+.1*roll,'#fff');
      paint.addColorStop(.64+.1*roll,'#fff');
      paint.addColorStop(1,'#aec6df');
      ctx.fillStyle=paint;
      ctx.fill(planeBody);
      ctx.fillStyle='#355578';
      ctx.fill(glass); ctx.scale(-1,1); ctx.fill(glass);
      ctx.strokeStyle='#a3bad0'; ctx.lineWidth=1.2;
      ctx.beginPath(); ctx.moveTo(0,22); ctx.lineTo(2.5*roll,34); ctx.stroke();
    }else{
      ctx.fillStyle='#fff'; ctx.fill(planeBody);
    }
    ctx.restore();
  }

  function path(ctx,cam,leg,t,active) {
    if(t<=0)return;
    const count=leg.path.length-1;
    ctx.beginPath();
    let pen=false, visible=false, z=0, n=0;
    for(let i=0;i<=Math.ceil(t*count);i++) {
      const pos=cam.project(i>t*count?leg.flight(t):leg.path[i]);
      if(!pos){pen=false;continue;}
      if(pen)ctx.lineTo(pos.x,pos.y);else ctx.moveTo(pos.x,pos.y);
      if(pos.x>=-10&&pos.x<=W+10&&pos.y>=-10&&pos.y<=H+10) visible=true;
      z+=pos.depth; n++; pen=true;
    }
    if(!visible)return;
    const lw=clamp(5/sqrt(z/n),2.6,6);
    ctx.lineCap='round';ctx.lineJoin='round';
    ctx.strokeStyle=active?'rgba(38,152,255,.32)':'rgba(5,46,98,.4)';
    ctx.lineWidth=active?lw*2.3:lw+2;ctx.stroke();
    ctx.strokeStyle=active?'#79caff':'rgba(86,159,255,.91)';
    ctx.lineWidth=lw;ctx.stroke();
    if(active){
      ctx.strokeStyle='rgba(209,245,255,.55)';
      ctx.lineWidth=lw*.35;ctx.stroke();
    }
  }

  const font='Manrope, system-ui, sans-serif';
  function text(ctx,txt,size,x,y,width=630,weight=800){
    ctx.textAlign='center';ctx.fillStyle='#fff';
    ctx.font=weight+' '+size+'px '+font;
    ctx.fillText(txt,x,y,width);
  }
  function pin(ctx,p,r=10) {
    ctx.beginPath();ctx.arc(p.x,p.y,r,0,2*PI);
    ctx.fillStyle='#6fdaff';ctx.fill();ctx.lineWidth=2.5;ctx.strokeStyle='#112d56';ctx.stroke();
  }
  function tag(ctx,city,p,alpha,jet) {
    if(!p||alpha<=0)return;
    alpha*=step(-15,60,min(p.x,W-p.x))*step(50,135,min(p.y,H-p.y));
    if(!alpha)return;
    const flag=flagEmoji(city.iso);
    ctx.save();ctx.globalAlpha=alpha;
    ctx.font='800 34px '+font;
    const w1=min(437,ctx.measureText(city.name).width);
    ctx.font='600 23px '+font;
    const w2=min(465,ctx.measureText(city.country).width);
    const w=max(w1+(flag?48:0),w2)+46;
    const x=clamp(p.x,w/2+24,W-w/2-24), side=city.side||-1;
    // Put a label above or below its pin for the entire stop. Give the
    // approaching jet right of way when it passes directly over the label.
    const distance=jet ? max(0,side*(jet.y-p.y))*step(w/2+150,w/2+49,abs(jet.x-x)) : 0;
    const y=clamp(p.y+side*(97+distance),175,H-145);
    alpha*=1-step(85,185,distance);
    ctx.globalAlpha=alpha;
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(p.x,p.y);
    ctx.lineWidth=1.5;ctx.strokeStyle='rgba(229,246,255,.79)';ctx.stroke();
    pin(ctx,p,clamp(7.5/sqrt(p.depth),4,10));
    ctx.translate(x,y);
    ctx.beginPath();
    if(ctx.roundRect)ctx.roundRect(-w/2,-47,w,94,20);else ctx.rect(-w/2,-47,w,94);
    ctx.fillStyle='rgba(3,17,41,.82)';ctx.fill();ctx.lineWidth=1.4;
    ctx.strokeStyle='rgba(231,247,255,.30)';ctx.stroke();
    if(flag){
      ctx.font='30px "Apple Color Emoji", "Noto Color Emoji", "Segoe UI Emoji", sans-serif';
      ctx.textAlign='center';ctx.fillStyle='#fff';
      // Devices without flag ligatures render two regional indicator letters.
      if(ctx.measureText(flag).width>41)text(ctx,city.iso,21,-w1/2-4,-6,36);
      else ctx.fillText(flag,-w1/2-4,-3,38);
    }
    text(ctx,city.name,34,flag?24:0,-3,w1);
    text(ctx,city.country,23,0,29,w2,600);
    ctx.restore();
  }

  function legBetween(a,b,count) {
    const arc=geodesic(a.p,b.p,a.e,b.e), angle=arc.angle;
    const altitude=min(.15,angle*(.15+.016*(count%4)));
    const bend=min(.023,.041*angle)*(1+.18*(count%4));
    function flight(t){
      const s=sin(t*PI);
      return mul(unit(add(arc.at(t),mul(arc.axis,s*bend))),1+altitude*s);
    }
    const segments=Math.ceil(45+angle*68);
    return {a,b,angle,flight,orient:arc.orient,
      path:Array.from({length:segments+1},(_,i)=>flight(i/segments)),
      range:clamp(.275+.82*angle,.30,1.36)};
  }

  // Settle into the departure view, then follow just behind the aircraft.
  // Cap the angular gap on long arcs so the jet never outruns the camera.
  function follow(leg,u){
    const lead=min(.11,.15/leg.length);
    const phase=clamp((u-lead)/(1-2*lead),0,1);
    const progress=mix(phase,ease(phase),.62);
    const pan=mix(ease(u),progress,.58)-min(.083,.067/leg.angle)*sin(PI*progress);
    const home=mix(leg.a.range,leg.b.range,pan);
    const radius=mix(home,max(leg.range,home),4*pan*(1-pan));
    const heading=mix(leg.a.heading,leg.b.heading,ease(u));
    return {progress,cam:camera(leg.orient(pan),radius,tilt(radius),heading)};
  }

  function arrival(ctx,p,seconds){
    if(!p||seconds<0||seconds>.52)return;
    const f=seconds/.52;
    ctx.save();
    ctx.globalAlpha=(1-f)*.87;
    ctx.beginPath();ctx.arc(p.x,p.y,10+35*ease(f),0,2*PI);
    ctx.strokeStyle='#c7e8ff';ctx.lineWidth=2.2;ctx.stroke();
    ctx.fillStyle='rgba(102,184,255,.23)';ctx.fill();
    ctx.restore();
  }

  function flagEmoji(iso){
    return /^[A-Z]{2}$/.test(iso)?String.fromCodePoint(...Array.from(iso,c=>c.charCodeAt(0)+127397)):'';
  }

  function title(ctx,year,t) {
    const alpha=1-step(1.15,1.64,t);
    if(!alpha)return;
    ctx.save();
    ctx.globalAlpha=alpha;
    ctx.translate(W/2,766-24*ease(t/1.64));
    const scale=.95+.055*ease(t/1.64);
    ctx.scale(scale,scale);
    ctx.textAlign='center';ctx.fillStyle='white';
    ctx.lineWidth=7;ctx.strokeStyle='rgba(2,9,25,.83)';ctx.lineJoin='round';
    for(const [line,size,y] of year?[['Everywhere I went',70,0],['in '+year,76,82]]:[['Everywhere I went',70,0]]){
      ctx.font='800 '+size+'px '+font;
      ctx.strokeText(line,0,y,618);ctx.fillText(line,0,y,618);
    }
    ctx.restore();
  }

  function recapFlags(ctx,codes,time){
    if(!codes.length)return;
    const cols=min(codes.length,12), rows=Math.ceil(codes.length/cols);
    const size=min(46,Math.floor(610/cols*.84),Math.floor(103/rows*.82));
    const gap=size*1.23;
    for(let i=0;i<codes.length;i++){
      const row=Math.floor(i/cols), inRow=min(cols,codes.length-row*cols);
      const x=W/2+(i%cols-(inRow-1)/2)*gap;
      const alpha=step(0,.27,time-.34*i/codes.length);
      const y=277+row*gap+10*(1-alpha);
      const flag=flagEmoji(codes[i]);
      ctx.globalAlpha=alpha;
      ctx.font=size+'px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
      if(!flag||ctx.measureText(flag).width>size*1.4)text(ctx,codes[i],size*.65,x,y,gap-3);
      else ctx.fillText(flag,x,y,size*1.15);
    }
  }
  class FlightGlobe {
    constructor(canvas,earthImage) {
      this.ctx=canvas.getContext('2d',{alpha:false});
      this.img=earthImage;
      try{this.gpu=makeGPU(earthImage);} catch(e){console.warn('Using software globe',e);}
      this.setRoute([],'');
    }

    setRoute(stops,year) {
      this.year=String(year??'');
      const points=[],unique=new Map(),countries=new Set(),repeats=new Map();
      for(const s of stops){
        const p=point(+s.lat,+s.lon);
        const key=p.map(v=>Math.round(v*1e6)).join('/');
        // Co-located stops can't form a flight. A later return still gets its own arc.
        if(points.length&&points[points.length-1].key===key)continue;
        const city={...s,p,key,e:east(s.lon)};
        points.push(city);unique.set(key,city);countries.add(s.iso||s.country);
      }
      this.points=points;
      this.legs=[];
      for(let i=1;i<points.length;i++){
        const a=points[i-1],b=points[i],id=a.key+'>'+b.key;
        const n=repeats.get(id)||0;
        this.legs.push(legBetween(a,b,n));
        repeats.set(id,n+1);
      }
      this.countries=Array.from(countries);
      this.summary=unique.size+' stops  ·  '+countries.size+(countries.size===1?' country':' countries');
      this.duration=0; this.previewTime=0;
      if(!this.legs.length)return;

      // Snap arrivals to a 120 BPM grid. Let short itineraries breathe.
      const extra=this.legs.length<=12 ? 1 : 0;
      let time=2;
      for(const leg of this.legs){
        leg.start=time;
        const beats=leg.angle<.43?2:leg.angle<.88?3:leg.angle<1.22?4:leg.angle<2.05?5:6;
        leg.length=(beats+extra)*.5;
        time+=leg.length;
      }
      this.end=time;
      this.duration=time+3.5;
      const hero=this.legs[1]||this.legs[0];
      this.previewTime=hero.start+hero.length-.36;
      for(let i=0;i<points.length;i++){
        const before=this.legs[i-1],after=this.legs[i];
        points[i].range=clamp(.205+min(before?.angle??PI,after?.angle??PI)*.92,.21,.535);
        points[i].heading=.117*sin(1.67*i+.37);
        const c=camera([points[i].p,points[i].e],points[i].range,tilt(points[i].range),points[i].heading);
        const incoming=before ? c.project(before.flight(.95)) : null;
        const outgoing=after ? c.project(after.flight(.05)) : null;
        points[i].side=((incoming?.y??mid)+(outgoing?.y??mid)<2*mid)?1:-1;
      }

      const first=points[0],last=points[points.length-1];
      const start=turn(first.p,cross(first.p,first.e),-.34);
      this.openArc=geodesic(start,first.p,east(atan2(start[1],start[0])/rad),first.e);
      let average=[0,0,0];
      for(const s of unique.values()) average=add(average,s.p);
      const target=dot(average,average)<1e-7?last.p:unit(average);
      this.finalArc=geodesic(last.p,target,last.e,east(atan2(target[1],target[0])/rad));
    }

    // Preview, scrubbing and encoding all sample this same continuous move.
    frameAt(seconds){
      const t=clamp(seconds,0,this.duration);
      const leg=this.legs.find(l=>t<l.start+l.length)||this.legs[this.legs.length-1];
      if(!leg){
        const city=this.points[0];
        const cam=city?camera([city.p,city.e],.62,.65):camera([point(35,-12),east(-12)],2.83,.04);
        return {t,cam};
      }
      const u=clamp((t-leg.start)/leg.length);
      const out=step(.38,2.7,t-this.end);
      let {cam,progress}=follow(leg,u);
      if(t<2){
        const w=step(0,2,t);
        const d=Math.exp(mix(Math.log(2.56),Math.log(leg.a.range),w));
        const pitch=mix(.12,tilt(leg.a.range),w);
        cam=camera(this.openArc.orient(w),d,pitch,mix(-.14,leg.a.heading,w));
      }else if(out>0){
        const d=Math.exp(mix(Math.log(leg.b.range),Math.log(2.96),out));
        const pitch=mix(tilt(leg.b.range),.015,out);
        cam=camera(this.finalArc.orient(out),d,pitch,leg.b.heading*(1-out));
      }
      return {t,leg,cam,progress};
    }

    draw(seconds=0) {
      const ctx=this.ctx,{t,leg,cam,progress}=this.frameAt(seconds);
      ctx.save(); ctx.scale(ctx.canvas.width/W,ctx.canvas.height/H);
      if(!this.gpu||!this.gpu(ctx,cam)){
        if(!this.cpu)this.cpu=makeCPU(this.img);
        this.cpu(ctx,cam);
      }
      const done=new Set();
      const reveal=leg?step(1.43,1.86,t):1;
      for(const l of this.legs){
        path(ctx,cam,l,l===leg?progress:1,l===leg&&progress<1);
        if(l===leg)break;
      }
      for(let i=0;i<this.points.length;i++){
        const city=this.points[i];
        if(i>0){
          const incoming=this.legs[i-1];
          if(t<incoming.start+incoming.length-.12)break;
        }
        if(done.has(city.key))continue;
        done.add(city.key);
        const p=cam.project(city.p);
        if(p){
          ctx.globalAlpha=reveal;
          pin(ctx,p,clamp(7.5/sqrt(p.depth),4,10));
          ctx.globalAlpha=1;
        }
      }
      if(leg){
        const pa=cam.project(leg.a.p),pb=cam.project(leg.b.p);
        const p=cam.project(leg.flight(progress));
        const elapsed=t-leg.start,remaining=leg.length-elapsed;
        const hold=min(.47,leg.length*.37);
        arrival(ctx,pa,elapsed+.07);
        if(leg===this.legs[this.legs.length-1])arrival(ctx,pb,.07-remaining);
        tag(ctx,leg.a,pa,reveal*(1-step(hold-.15,hold+.08,elapsed)),p);
        tag(ctx,leg.b,pb,(1-step(hold-.15,hold+.08,remaining))*(1-step(.29,.62,-remaining)),p);
        if(progress>0&&progress<1){
          const prior=cam.project(leg.flight(progress-.001)),next=cam.project(leg.flight(progress+.001));
          if(p&&prior&&next){
            const angle=atan2(next.y-prior.y,next.x-prior.x)+PI/2;
            ctx.save();
            ctx.globalAlpha=step(0,.07,min(progress,1-progress));
            aircraft(ctx,p.x,p.y,angle,.92+.10*ctx.globalAlpha,sin(2*PI*progress));
            ctx.restore();
          }
        }
      }else if(this.points.length)tag(ctx,this.points[0],cam.project(this.points[0].p),1,false);
      ctx.shadowColor='rgba(1,11,33,.86)';ctx.shadowBlur=9;ctx.shadowOffsetY=2;
      if(leg)title(ctx,this.year,t);
      if(this.year){
        ctx.globalAlpha=reveal*(leg?1-step(.48,1.04,t-this.end):1);
        aircraft(ctx,65,115,.72,.40);
        text(ctx,this.year,28,133,125,84);
      }
      if(leg&&t>this.end+1.38){
        const age=t-this.end-1.38;
        ctx.globalAlpha=step(0,.47,age);
        text(ctx,this.summary,46,W/2,211+17*(1-ctx.globalAlpha));
        recapFlags(ctx,this.countries,age-.21);
      }
      ctx.restore();
    }
  }
  window.FlightGlobe=FlightGlobe;
})();
