/* =========================================================================
 * TETRA NOVA — shaders.js
 * All GLSL. Everything procedural: nebula background, glass board,
 * beveled neon cubes, particles, lightning, sprites, bloom, composite.
 * ========================================================================= */
(function () {
  'use strict';
  const S = {};

  const NOISE = `
  float hash21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
  float vnoise(vec2 p){
    vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
    float a=hash21(i), b=hash21(i+vec2(1,0)), c=hash21(i+vec2(0,1)), d=hash21(i+vec2(1,1));
    return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
  }
  float fbm(vec2 p){
    float v=0., a=.5; mat2 m=mat2(1.6,1.2,-1.2,1.6);
    for(int i=0;i<5;i++){ v+=a*vnoise(p); p=m*p; a*=.5; }
    return v;
  }
  vec3 hsv(float h,float s,float v){
    vec3 k=abs(mod(h*6.+vec3(0.,4.,2.),6.)-3.)-1.;
    return v*mix(vec3(1.), clamp(k,0.,1.), s);
  }`;

  // ---- fullscreen triangle ----
  S.QUAD_VS = `#version 300 es
  out vec2 vUV;
  void main(){
    vec2 p = vec2(float((gl_VertexID<<1)&2), float(gl_VertexID&2));
    vUV = p;
    gl_Position = vec4(p*2.-1., 0., 1.);
  }`;

  // ---- procedural nebula background ----
  S.BG_FS = `#version 300 es
  precision highp float;
  in vec2 vUV; out vec4 o;
  uniform vec2 uRes; uniform float uTime; uniform float uHue;
  uniform float uEnergy; uniform float uDanger; uniform float uWarp;
  ${NOISE}
  void main(){
    vec2 frag = vUV*uRes;
    vec2 uv = (frag*2.-uRes)/uRes.y;
    float r = length(uv);
    float ang = atan(uv.y, uv.x);

    // level-up hyperspace warp
    vec2 wuv = uv / (1. + uWarp*2.2*exp(-r*1.2));
    float streaks = uWarp * pow(vnoise(vec2(ang*10., r*3. - uTime*22.)), 3.) * 2.2;

    float t = uTime*0.045;
    vec2 p = wuv*1.6;
    vec2 q = vec2(fbm(p+t), fbm(p+vec2(5.2,1.3)-t*.8));
    vec2 w = vec2(fbm(p+2.0*q+vec2(1.7,9.2)+t*1.4), fbm(p+2.0*q+vec2(8.3,2.8)-t*1.1));
    float f = fbm(p+2.2*w);

    vec3 col = vec3(0.012,0.014,0.03);
    col += hsv(uHue + q.x*0.13, 0.8, 1.0) * pow(f,2.0) * 0.85;
    col += hsv(uHue + 0.55 + w.y*0.12, 0.75, 1.0) * pow(max(w.x*f,0.),2.4) * 0.9;
    col += hsv(uHue + 0.08, 0.5, 1.0) * pow(q.y*f, 3.5) * 1.4;

    // aurora band
    float band = smoothstep(.5,.0,abs(uv.y - .32*sin(uv.x*1.3+uTime*.21) + .15));
    col += hsv(uHue+0.32, 0.7, 0.55) * band * fbm(uv*3.+t*2.) * 0.55;

    // star layers
    for(int i=0;i<3;i++){
      float fi = float(i);
      vec2 sp = uv*(9.+fi*11.) + vec2(fi*7.13, uTime*(.01+fi*.008));
      vec2 cell = floor(sp);
      float h = hash21(cell);
      vec2 fr = fract(sp)-.5;
      float star = smoothstep(.12,.0,length(fr - (vec2(hash21(cell+3.1),hash21(cell+7.7))-.5)*.6));
      float tw = .55+.45*sin(uTime*(1.+h*5.)+h*40.);
      col += vec3(.9,.95,1.) * star * step(.82,h) * tw * (.5+fi*.28) * (1.+uEnergy*1.2);
    }

    // music pulse from center — a whisper, never a wave
    col *= 1.0 + uEnergy*0.3*exp(-r*1.6);
    col += hsv(uHue+.45, .5, 1.) * exp(-abs(r - (1.-uEnergy)*1.5)*10.) * uEnergy * 0.05;
    col += streaks * hsv(uHue+.5,.4,1.);

    // speaker wall: ten procedural subwoofers, all sizes, scattered in
    // pseudo-3D (tilted ellipses, depth dimming), slamming with the bass
    {
      vec4 SPK[10] = vec4[10](
        vec4(-1.30, -0.45, 0.45, 1.00),
        vec4( 1.30, -0.45, 0.45, 1.00),
        vec4(-0.82, -0.92, 0.30, 0.92),
        vec4( 0.86, -0.94, 0.28, 0.92),
        vec4(-1.06,  0.55, 0.26, 0.85),
        vec4( 1.10,  0.58, 0.24, 0.85),
        vec4(-1.55,  0.10, 0.16, 0.60),
        vec4( 1.56,  0.06, 0.18, 0.60),
        vec4(-1.44,  0.86, 0.12, 0.50),
        vec4( 1.42,  0.88, 0.13, 0.50)
      );
      float pump = pow(uEnergy, 1.7);              // percussive: hits hard, settles fast
      for(int i=0;i<10;i++){
        vec2 c = SPK[i].xy;
        float fi = float(i);
        float ey = 0.88;                                              // unified orientation
        float rad = SPK[i].z * (1.0 + pump*0.09 + sin(uTime*72.0 + fi*2.1)*0.014*pump*pump);
        vec2 rel = (uv - c) / vec2(1.0, ey);
        float d = length(rel) / rad;
        if(d < 1.25){
          float depth = SPK[i].w;
          float bright = depth * (0.16 + pump*0.1);   // steady tone, only a hint of flash
          vec3 tint = hsv(uHue + 0.05, 0.35, 1.0);
          float soft = mix(0.10, 0.045, depth);                        // far cones blur softer
          float rim = smoothstep(soft, 0.0, abs(d - 1.0));
          float surr = smoothstep(soft*0.8, 0.0, abs(d - 0.82));
          float ridge = (0.5+0.5*sin(d*34.0)) * smoothstep(0.8, 0.35, d) * 0.28;
          float cap = smoothstep(0.2, 0.12, d);
          float caphi = smoothstep(0.16, 0.02, length(rel - vec2(rad*0.04, rad*0.06)) / rad);
          float coneShade = smoothstep(0.82, 0.25, d) * 0.5;
          float topLight = clamp(0.5 - rel.y/rad*0.35, 0., 1.);        // pseudo-3D top lighting
          col = mix(col, col*0.35, smoothstep(1.0, 0.9, d) * 0.7 * depth);
          col += tint * (rim*0.9 + surr*0.5 + ridge + cap*0.55 + caphi*0.35 - coneShade*0.12) * bright * (0.7 + topLight*0.5);
        }
      }
    }

    // danger takeover
    vec3 danger = vec3(.32,.015,.045)*(pow(f,1.6)*1.6+.25) * (1.+.3*sin(uTime*6.3));
    col = mix(col, danger, uDanger*.85);

    // corner falloff
    col *= 1.0 - 0.32*pow(r*.62, 2.2);
    o = vec4(col, 1.0);
  }`;

  // ---- world-space panel (glass board back) ----
  S.PANEL_VS = `#version 300 es
  uniform mat4 uProj, uView, uModel;
  uniform vec2 uHalf;
  out vec2 vUV; out vec2 vLocal;
  void main(){
    vec2 p = vec2(float(gl_VertexID&1)*2.-1., float((gl_VertexID>>1)&1)*2.-1.);
    vLocal = p*uHalf;
    vUV = p*.5+.5;
    gl_Position = uProj*uView*uModel*vec4(p.x*uHalf.x, p.y*uHalf.y, 0., 1.);
  }`;

  S.GLASS_FS = `#version 300 es
  precision highp float;
  in vec2 vUV; in vec2 vLocal; out vec4 o;
  uniform sampler2D uBg; uniform vec2 uRes;
  uniform float uTime; uniform vec3 uAccent; uniform float uEnergy; uniform float uDanger;
  uniform vec2 uHalf;
  ${NOISE}
  float sdBox(vec2 p, vec2 b, float r){
    vec2 d = abs(p)-b+r;
    return length(max(d,0.)) + min(max(d.x,d.y),0.) - r;
  }
  void main(){
    float d = sdBox(vLocal, uHalf-vec2(.08), .42);
    float inside = 1.-smoothstep(-.02,.02,d);
    vec2 suv = gl_FragCoord.xy/uRes;
    vec2 wob = vec2(fbm(vLocal*.8+uTime*.12), fbm(vLocal*.8+3.7-uTime*.1))-.5;
    vec3 bg = texture(uBg, suv + wob*.02*inside).rgb;
    vec3 col = bg*.22 + vec3(.015,.02,.05);
    // cell grid
    vec2 g = abs(fract(vUV*vec2(10.,20.))-.5);
    float line = smoothstep(.44,.5,max(g.x,g.y));
    col += uAccent * line * .06;
    // scan shimmer
    col += uAccent * .035 * (0.5+0.5*sin(vLocal.y*2.2 - uTime*2.4));
    // border glow
    float ring = exp(-abs(d)*6.0);
    vec3 acc = mix(uAccent, vec3(1.,.08,.12), uDanger);
    col += acc * ring * (0.9 + 0.9*uEnergy + 0.25*sin(uTime*3.1+vLocal.y*.5));
    float a = inside*.78 + ring*.9;
    o = vec4(col, clamp(a,0.,1.));
  }`;

  // ---- instanced beveled cubes (board cells / pieces / pillars) ----
  S.CUBE_VS = `#version 300 es
  layout(location=0) in vec3 aPos;
  layout(location=1) in vec3 aNrm;
  layout(location=2) in vec2 aUV;
  layout(location=3) in vec3 iPos;
  layout(location=4) in vec3 iScale;
  layout(location=5) in vec3 iColor;
  layout(location=6) in vec2 iEmA;
  uniform mat4 uProj, uView, uModel;
  uniform mat3 uNrm;
  uniform float uBeat;
  out vec3 vN; out vec3 vWP; out vec2 vUV; out vec3 vCol; out vec2 vEmA;
  void main(){
    // minos breathe with the kick — tiny so silhouettes never shift
    vec3 lp = aPos*(iScale*(1.0 + uBeat*0.025)) + iPos;
    vec4 wp = uModel*vec4(lp,1.);
    vN = uNrm*aNrm; vWP = wp.xyz; vUV = aUV; vCol = iColor; vEmA = iEmA;
    gl_Position = uProj*uView*wp;
  }`;

  S.CUBE_FS = `#version 300 es
  precision highp float;
  in vec3 vN; in vec3 vWP; in vec2 vUV; in vec3 vCol; in vec2 vEmA;
  uniform vec3 uCam; uniform float uTime; uniform float uBeat;
  out vec4 o;
  void main(){
    vec3 N = normalize(vN);
    vec3 V = normalize(uCam - vWP);
    vec3 L1 = normalize(vec3(.35,.8,.55));
    vec3 L2 = normalize(vec3(-.5,-.25,.6));
    float diff = max(dot(N,L1),0.)*.85 + max(dot(N,L2),0.)*.3 + .16;
    vec2 e = min(vUV, 1.-vUV);
    float de = min(e.x, e.y);
    float edge = 1.-smoothstep(.02,.15,de);
    float fres = pow(1.-clamp(dot(N,V),0.,1.), 2.3);
    vec3 base = vCol*vCol*diff;
    float em = vEmA.x;
    float pulse = .6+.4*sin(uTime*2.6 + vWP.y*.7 + vWP.x*.3);
    vec3 col = base
      + vCol*em*pulse*(0.32 + edge*1.7)
      + fres*vCol*(.55+em*.5)
      + vec3(1.)*edge*em*.3
      // beat glow: every mino's edge flashes with the kick (hue untouched)
      + vCol*edge*uBeat*0.55 + vCol*uBeat*0.08;
    vec3 H = normalize(L1+V);
    col += vec3(1.)*pow(max(dot(N,H),0.), 44.)*.55;
    o = vec4(col, vEmA.y);
  }`;

  // ---- instanced spinning particle cubes (debris) ----
  S.PCUBE_VS = `#version 300 es
  layout(location=0) in vec3 aPos;
  layout(location=1) in vec3 aNrm;
  layout(location=2) in vec2 aUV;
  layout(location=3) in vec3 iPos;
  layout(location=4) in float iSize;
  layout(location=5) in vec3 iAxis;
  layout(location=6) in float iAng;
  layout(location=7) in vec3 iColor;
  layout(location=8) in vec2 iEmA;
  uniform mat4 uProj, uView, uModel;
  uniform mat3 uNrm;
  out vec3 vN; out vec3 vWP; out vec2 vUV; out vec3 vCol; out vec2 vEmA;
  vec3 rotAA(vec3 v, vec3 ax, float an){
    float c=cos(an), s=sin(an);
    return v*c + cross(ax,v)*s + ax*dot(ax,v)*(1.-c);
  }
  void main(){
    vec3 lp = rotAA(aPos*iSize, iAxis, iAng) + iPos;
    vec4 wp = uModel*vec4(lp,1.);
    vN = uNrm*rotAA(aNrm, iAxis, iAng);
    vWP = wp.xyz; vUV = aUV; vCol = iColor; vEmA = iEmA;
    gl_Position = uProj*uView*wp;
  }`;

  // ---- additive stretched-billboard sparks ----
  S.SPARK_VS = `#version 300 es
  layout(location=0) in vec3 iPos;
  layout(location=1) in vec3 iDir;
  layout(location=2) in vec2 iLW;   // length, width
  layout(location=3) in vec3 iColor;
  layout(location=4) in float iAlpha;
  uniform mat4 uProj, uView, uModel;
  uniform vec3 uCam;
  out vec2 vUV; out vec3 vCol; out float vA;
  void main(){
    vec2 c = vec2(float(gl_VertexID&1)-.5, float((gl_VertexID>>1)&1)-.5);
    vec3 p0 = (uModel*vec4(iPos,1.)).xyz;
    vec3 dw = (uModel*vec4(iDir,0.)).xyz;
    float dl = max(length(dw), 1e-5);
    vec3 dn = dw/dl;
    vec3 toCam = normalize(uCam - p0);
    vec3 right = cross(dn, toCam);
    float rl = length(right);
    right = rl > 1e-4 ? right/rl : vec3(0.,1.,0.);
    vec3 pos = p0 + dn*(c.x*iLW.x) + right*(c.y*iLW.y);
    vUV = c; vCol = iColor; vA = iAlpha;
    gl_Position = uProj*uView*vec4(pos,1.);
  }`;

  S.SPARK_FS = `#version 300 es
  precision highp float;
  in vec2 vUV; in vec3 vCol; in float vA;
  out vec4 o;
  void main(){
    float ax = max(1.-abs(vUV.x)*2., 0.);
    float ay = max(1.-abs(vUV.y)*2., 0.);
    float a = pow(ax*ay, 1.4);
    vec3 col = (vCol + vec3(.85)*pow(a,4.)) * a * vA;
    o = vec4(col, 0.);
  }`;

  // ---- additive lightning / beam strips ----
  S.STRIP_VS = `#version 300 es
  layout(location=0) in vec3 aPos;
  layout(location=1) in float aSide;
  layout(location=2) in float aAlpha;
  uniform mat4 uProj, uView, uModel;
  out float vSide; out float vA;
  void main(){
    vSide = aSide; vA = aAlpha;
    gl_Position = uProj*uView*uModel*vec4(aPos,1.);
  }`;

  S.STRIP_FS = `#version 300 es
  precision highp float;
  in float vSide; in float vA;
  uniform vec3 uColor;
  out vec4 o;
  void main(){
    float a = pow(max(1.-abs(vSide),0.), 1.6)*vA;
    vec3 col = (uColor + vec3(1.)*pow(a,3.))*a;
    o = vec4(col, 0.);
  }`;

  // ---- textured billboard sprite (popup text) ----
  S.SPRITE_VS = `#version 300 es
  uniform mat4 uProj, uView;
  uniform vec3 uPosW; uniform vec2 uSize; uniform float uRot;
  out vec2 vUV;
  void main(){
    vec2 c = vec2(float(gl_VertexID&1)-.5, float((gl_VertexID>>1)&1)-.5);
    vUV = vec2(c.x+.5, .5-c.y);
    float cs = cos(uRot), sn = sin(uRot);
    vec2 rc = mat2(cs,sn,-sn,cs)*(c*uSize);
    vec4 vp = uView*vec4(uPosW,1.);
    vp.xy += rc;
    gl_Position = uProj*vp;
  }`;

  S.SPRITE_FS = `#version 300 es
  precision highp float;
  in vec2 vUV; out vec4 o;
  uniform sampler2D uTex; uniform float uAlpha; uniform float uGlow;
  void main(){
    vec4 t = texture(uTex, vUV);
    o = vec4(t.rgb*(1.+uGlow), t.a)*uAlpha;
  }`;

  // ---- bloom ----
  S.BRIGHT_FS = `#version 300 es
  precision highp float;
  in vec2 vUV; out vec4 o;
  uniform sampler2D uTex; uniform float uTh; uniform float uKnee;
  void main(){
    vec3 c = texture(uTex, vUV).rgb;
    float l = max(c.r, max(c.g, c.b));
    float w = smoothstep(uTh, uTh+uKnee, l);
    o = vec4(c*w, 1.);
  }`;

  S.BLUR_FS = `#version 300 es
  precision highp float;
  in vec2 vUV; out vec4 o;
  uniform sampler2D uTex; uniform vec2 uDir;
  void main(){
    float w[5];
    w[0]=0.227027; w[1]=0.1945946; w[2]=0.1216216; w[3]=0.054054; w[4]=0.016216;
    vec3 c = texture(uTex, vUV).rgb*w[0];
    for(int i=1;i<5;i++){
      c += texture(uTex, vUV + uDir*float(i)).rgb*w[i];
      c += texture(uTex, vUV - uDir*float(i)).rgb*w[i];
    }
    o = vec4(c,1.);
  }`;

  // ---- final composite: bloom + shockwaves + CA + grade + flash ----
  S.COMP_FS = `#version 300 es
  precision highp float;
  in vec2 vUV; out vec4 o;
  uniform sampler2D uScene, uBloom1, uBloom2;
  uniform vec2 uRes; uniform float uTime;
  uniform float uCA, uVig, uGrain, uFade, uSat, uExposure, uDanger, uGlitch;
  uniform float uGlitchBase, uEdgeG, uLaunch;
  uniform float uFever, uAlarm;
  uniform vec4 uFlash;
  uniform vec4 uWaves[8];
  uniform int uNW;
  uniform vec4 uBursts[4];   // x,y (uv), seed, strength
  uniform int uNB;
  ${NOISE}
  void main(){
    vec2 uv = vUV;
    float aspect = uRes.x/uRes.y;
    vec2 duv = uv;
    float lip = 0.;
    for(int i=0;i<8;i++){
      if(i>=uNW) break;
      vec4 wv = uWaves[i];
      vec2 d = uv - wv.xy;
      d.x *= aspect;
      float dist = length(d);
      float band = exp(-pow((dist-wv.z)*11.,2.));
      vec2 dn = d/max(dist,1e-4);
      dn.x /= aspect;
      duv -= dn*band*wv.w*0.045;
      lip += band*wv.w;
    }
    // multi-mode digital glitch: event bursts (uGlitch) + ambient simmer
    // (uGlitchBase from danger/fever/alarm, kept subtle for readability)
    float gAll = clamp(uGlitch + uGlitchBase, 0., 1.2);
    float gseed = floor(uTime*24.);
    float gRow = 0.;
    // EDGE STATIC: beat-driven glitch confined to the screen rim —
    // the border crackles with the music while the playfield stays clean
    float rEdge = length((uv-.5)*vec2(aspect,1.));
    float mEdge = smoothstep(0.5, 0.92, rEdge);
    if(uEdgeG > 0.01 && mEdge > 0.01){
      float rowE = floor(uv.y*44.);
      float he = hash21(vec2(rowE, gseed+51.));
      duv.x += (he-.5) * uEdgeG * 0.06 * step(0.55, he) * mEdge;
    }
    if(gAll > 0.004){
      // horizontal slice shear
      float row = floor(uv.y*30.);
      float h = hash21(vec2(row, gseed));
      gRow = step(0.62, h);
      duv.x += (h-.5) * gAll * 0.11 * gRow;
      duv.y += (hash21(vec2(row, gseed+9.))-.5) * gAll * 0.012 * gRow;
      // vertical slice shear — center-masked so the stack stays readable
      if(gAll > 0.18){
        float colV = floor(uv.x*24.);
        float hv = hash21(vec2(colV, gseed+31.));
        duv.y += (hv-.5) * (gAll-0.18) * 0.1 * step(0.74, hv) * mix(0.35, 1.0, mEdge);
      }
      // block-chunk datamosh displacement — big events only, and spatially
      // masked so the center playfield barely moves (edges take the hit)
      if(gAll > 0.5){
        vec2 cell = floor(uv*vec2(6.,5.));
        float hb = hash21(cell + gseed*7.);
        if(hb > 0.8){
          float cMask = mix(0.15, 1.0, mEdge);
          duv += (vec2(hash21(cell+gseed), hash21(cell+gseed+3.)) - .5) * (gAll-0.5) * 0.16 * cMask;
        }
      }
    }
    vec2 cc = duv-.5;
    float rr = length(cc);
    float ca = (uCA + gAll*0.012 + uLaunch*0.014)*(.35+rr*1.8);
    vec3 col;
    col.r = texture(uScene, duv + cc*ca).r;
    col.g = texture(uScene, duv).g;
    col.b = texture(uScene, duv - cc*ca).b;
    // roller-coaster launch: the frame streaks outward from the center,
    // piling on through the READY 溜め and releasing on GO
    if(uLaunch > 0.01){
      // the frame stays sharp — its COLORS detach and stream outward from the
      // center in accelerating concentric waves (roller-coaster launch)
      vec3 trail = vec3(0.);
      float wsum = 0.;
      for(int i=1;i<8;i++){
        float k = float(i)/7.0;
        float s = 1.0 - uLaunch*0.5*k*(0.2+rr);
        float w = (1.0-k)*(1.0-k);
        trail += texture(uScene, .5 + cc*s).rgb * w;
        wsum += w;
      }
      trail /= wsum;
      float flow = fract(rr*3.0 - uTime*(1.5 + uLaunch*4.5));
      float ringMask = smoothstep(0.0, 0.35, flow) * smoothstep(1.0, 0.6, flow);
      col += trail * uLaunch * (0.5 + ringMask*1.0) * (0.25 + rr*1.5);
    }
    // glitch channel shuffle on affected slices
    if(gAll > 0.004 && gRow > 0.5){
      float h2 = hash21(vec2(floor(uv.y*30.), gseed+3.));
      col = mix(col, col.gbr, gAll * step(0.72, h2));
    }
    // digital noise blocks — the pixelated confetti of malfunction.
    // Center-masked: the rim gets the full show, the playfield only a whisper
    if(gAll > 0.16){
      float cMaskN = mix(0.3, 1.0, mEdge);
      vec2 nb = floor(uv*vec2(48.,27.));
      float hn = hash21(nb + gseed*13.);
      if(hn > 0.94) col = mix(col, hsv(hash21(nb+gseed), 0.85, 1.2), min(1., (gAll-0.16)*1.1) * cMaskN);
      // occasional larger chunks
      vec2 nb2 = floor(uv*vec2(14.,8.));
      float hn2 = hash21(nb2 + gseed*17.);
      if(hn2 > 0.975) col = mix(col, col.brg*1.2, min(1., (gAll-0.16)*0.8) * cMaskN);
    }
    // negative-frame flicker (extreme only)
    if(gAll > 0.75){
      float inv = step(0.55, hash21(vec2(gseed, 7.)));
      col = mix(col, vec3(1.15)-col, inv*(gAll-0.75)*1.5);
    }
    // edge static sparkle: colored rim pixels popping on the beat
    if(uEdgeG > 0.01 && mEdge > 0.01){
      vec2 nb3 = floor(uv*vec2(64.,36.));
      float hn3 = hash21(nb3 + gseed*23.);
      if(hn3 > 0.93) col += hsv(hash21(nb3+gseed), 0.6, 1.) * uEdgeG * mEdge * 0.55;
    }
    vec3 bloom = texture(uBloom1, duv).rgb*0.95 + texture(uBloom2, duv).rgb*1.25;
    col += bloom*1.12;
    col += lip*.2;
    // radial impact rays
    for(int i=0;i<4;i++){
      if(i>=uNB) break;
      vec4 b = uBursts[i];
      vec2 d = uv - b.xy;
      d.x *= aspect;
      float r = length(d);
      float ang = atan(d.y, d.x);
      float rays = pow(vnoise(vec2(ang*7.5 + b.z, b.z*3.)), 4.);
      float env = b.w;
      col += vec3(1.,.97,.9) * rays * exp(-r*1.7) * env * 1.6;
      col += vec3(1.) * exp(-r*16.) * env * 1.4;
    }
    // FEVER: rainbow ring pulsing around the screen edge
    if(uFever > 0.004){
      float ang2 = atan(cc.y, cc.x);
      vec3 rain = hsv(fract(uTime*0.55 + rr*1.1 + ang2*0.159), 0.95, 1.0);
      col += rain * pow(rr*1.28, 3.2) * uFever * (0.75 + 0.25*sin(uTime*7.));
    }
    // ALARM: rotating red warning beacons
    if(uAlarm > 0.004){
      float ang3 = atan(cc.y, cc.x);
      float beam = pow(abs(cos(ang3 - uTime*3.6)), 14.);
      float beam2 = pow(abs(cos(ang3 - uTime*3.6 + 1.5708)), 26.);
      col += vec3(1.,.07,.05) * (beam + beam2*.5) * uAlarm * (0.35 + rr*0.9) * (0.7+0.3*sin(uTime*11.));
    }
    col = vec3(1.)-exp(-col*uExposure);
    float g = dot(col, vec3(.299,.587,.114));
    col = mix(vec3(g), col, uSat);
    col *= 1. - uVig*pow(rr*1.32, 2.3);
    col += uDanger*(.22+.18*sin(uTime*5.2))*vec3(.75,.02,.06)*pow(rr*1.42,2.);
    col = mix(col, uFlash.rgb, clamp(uFlash.a,0.,1.));
    col += (hash21(uv*uRes + mod(uTime,10.)*61.7)-.5)*uGrain;
    col *= 1.-uFade;
    o = vec4(col, 1.);
  }`;

  window.TN = window.TN || {};
  window.TN.Shaders = S;
})();
