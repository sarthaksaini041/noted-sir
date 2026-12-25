/** Black liquid metal when `heat` is high, white balloons when it is low. */
export const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D F; uniform vec2 R,T; uniform vec3 room3; uniform float flip,time,level,size,gone;
out vec4 o;
float heat; vec3 bgA,bgB; // set for each pixel, so one picture can be angry on one side and calm on the other
void room(vec2 uv){
  float x=(uv.x-.5)*flip+.5+.012*sin(uv.y*19.+time*.7)+.006*sin(uv.y*47.-time*1.1);
  heat=x<room3.x?room3.y:room3.z; // where the border is, the heat on the angry side, the heat on the calm side
 float k=clamp((heat-.2)/.5,0.,1.);
  bgA=mix(vec3(.12,.42,1.),vec3(1.,.16,.04),k); bgB=mix(vec3(.03,.12,.78),vec3(.5,0.,.02),k);
}
float h2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}
float box(vec2 p,vec2 c,vec2 b,float s){vec2 q=abs(p-c)-b;return 1.-smoothstep(0.,s,max(q.x,q.y));}
vec4 tap(vec2 uv){vec4 f=texture(F,uv);f.xyz/=T.y;return f;}
vec2 shape(vec2 uv){ // silhouette (positive inside), height
  float s=size/T.y; vec2 p=uv; p.y+=(1.-smoothstep(.15,.6,heat))*.005*sin(time*1.1+uv.x*7.); float rage=smoothstep(.22,.8,heat);
  p+=rage*(.0015+.007*level)*vec2(sin(uv.y*24.+time*3.),sin(uv.x*17.-time*2.3));
  vec4 f=tap(p); float grow=rage*min(1.,.86+.04*sin(time*2.+uv.x*9.)+level*.3);
  float e=-mix(f.x,f.y,grow)-gone*.22*s;
  e+=rage*level*.012*s*smoothstep(.0,-.02*s,f.x); float chis=(1.-exp(-max(e,0.)/(.042*s)))*.062*s;
  return vec2(e,mix(f.z*.92*(1.-gone*.5),chis,smoothstep(.18,.6,heat)));
}
vec3 metal(vec3 r){ vec2 p=r.xy; float k=box(p,vec2(-.28,.74),vec2(.5,.05),.05)*1.25+box(p,vec2(.75,.1),vec2(.035,.5),.05)*.8+box(p,vec2(-.86,-.1),vec2(.02,.4),.05)*.5; vec3 c=vec3(.012,.004,.006)+k*vec3(1.,.95,.93); c+=bgA*smoothstep(-.15,-.95,r.y)*.75; c+=bgA*.10*smoothstep(.2,.9,abs(r.x)); return c;}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*vn(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return v;}
vec3 balloon(vec3 n,vec3 r,vec2 uv,float edge){ // white faces that read at a glance, with the shine only at the rim
  float rim=1.-smoothstep(0.,1.,edge); vec3 side=mix(vec3(.36,.50,.96),vec3(.80,.88,1.),smoothstep(-.4,.6,n.y));
  vec3 c=mix(vec3(1.),side,rim*.85); c=mix(c,vec3(.80,.87,1.),.35*smoothstep(-.05,-.6,n.y)); return min(c,vec3(1.));}
vec3 sky(vec2 uv,float asp){ // clouds that drift along the bottom of the sky
  vec2 p=uv*vec2(asp,1.); vec3 c=mix(bgB,bgA,smoothstep(-.05,1.,uv.y)); c=mix(c,vec3(.45,.72,1.),smoothstep(.62,1.15,uv.y)*.8);
  float t=time*.018; float d=fbm(p*1.7+vec2(t,0.)+.9*fbm(p*2.6-vec2(t*1.6,0.))); float w=smoothstep(.95,.18,abs(uv.y-1.02));
  float m=smoothstep(.50,.80,d+.34*w-.10); float lit=smoothstep(-.10,.16,d-fbm(p*1.7+vec2(t+.05,-.09)+.9*fbm(p*2.6-vec2(t*1.6,0.))));
  return mix(c,mix(vec3(.62,.74,1.),vec3(1.,.97,.95),.45+.55*lit),m*.88*smoothstep(.30,.95,uv.y));}
vec3 smoke(vec2 uv,float asp){ // heat haze around the letters, dark smoke closing in from the edges
  vec2 p=uv*vec2(asp,1.); float t=time*.10; vec2 q=vec2(fbm(p*2.2+vec2(0.,t)),fbm(p*2.2+vec2(5.2,t*1.2)));
  float d=fbm(p*2.+q*1.9+vec2(0.,t*1.4)); float far=length((uv-vec2(.5,.46))*vec2(1.25,1.15));
  vec3 c=mix(bgA,bgB,smoothstep(.34,.95,far+(d-.5)*.75)); c=mix(c,vec3(.10,0.,.01),smoothstep(.62,1.15,far+(d-.5)*.95)*.92);
  return c+vec3(.5,.20,.02)*smoothstep(.56,.78,d)*smoothstep(.62,.2,far)*.55;}
void main(){
  vec2 uv=gl_FragCoord.xy/R; uv.y=1.-uv.y; float asp=R.x/R.y,s=size/T.y; room(uv); float cool=1.-smoothstep(.15,.6,heat);
  
  vec3 bg=cool>.999?sky(uv,asp):cool<.001?smoke(uv,asp):mix(smoke(uv,asp),sky(uv,asp),cool);
  float sh=shape(uv-vec2(.018*s,.13*s)).x; bg=mix(bg,bg*vec3(.18,.22,.52),cool*.62*smoothstep(-.14*s,.08*s,sh));
  float glow=shape(uv).x; bg*=1.-(1.-cool)*.28*smoothstep(-.07*s,.0,glow);
  // Calm words stand on a solid navy block, which gives them a hard edge against sky and clouds
  if(cool>0.){ float block=-1e3; for(int i=1;i<=6;i++) block=max(block,shape(uv-vec2(.0,.017*s*float(i))).x); bg=mix(bg,vec3(.01,.05,.36),cool*smoothstep(-.022*s-.9/R.y,-.022*s+.9/R.y,max(block,glow))); }
  vec3 col=bg; float aa=.9/R.y; vec2 f=shape(uv); float cover=smoothstep(-aa,aa,f.x);
  if(cover>0.){ vec2 e=vec2(mix(2.6,1.5,heat)/R.x,mix(2.6,1.5,heat)/R.y); vec2 g=vec2(shape(uv+vec2(e.x,0)).y-shape(uv-vec2(e.x,0)).y,shape(uv+vec2(0,e.y)).y-shape(uv-vec2(0,e.y)).y)/(2.*e*vec2(asp,1.));
    float seam=exp(-max(f.x,0.)/(.016*s))*cool; g+=seam*.35*(vec2(vn(uv*vec2(asp,1.)*11./s),vn(uv*vec2(asp,1.)*11./s+5.))-.5);
    vec3 n=normalize(vec3(-g.x,g.y,mix(.95,.5,heat))); vec3 v=normalize(vec3((uv.x-.5)*.35,-(uv.y-.5)*.35,-1.)); vec3 r=reflect(v,n);
    float fr=pow(1.-max(n.z,0.),4.); vec3 a=balloon(n,r,uv,clamp(f.x/(.05*s),0.,1.)); vec3 b=metal(r)*.8+fr*bgA*.55; col=mix(bg,mix(a,b,smoothstep(.3,.6,heat)),cover); }
  col+=(h2(gl_FragCoord.xy+fract(time))-.5)*.02; o=vec4(col,1);
}
`;

export const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2. - 1., 0, 1);
}`;
