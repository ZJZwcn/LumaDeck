// Coordinates and optical distances are in logical pixels, not texture pixels.
cbuffer Scene : register(b0) {
    float2 size;
    float scale, frost;
    float2 pointer;
    float lightTheme, opening;
    float2 velocity;
    float hover, buttonX;
};
Texture2D behind : register(t0);
SamplerState linearClamp : register(s0);
float4 vs(uint vertex : SV_VertexID) : SV_Position {
    return float4(vertex == 2 ? 3 : -1, vertex == 1 ? 3 : -1, 0, 1);
}
float roundedBox(float2 p, float2 halfSize, float r) {
    float2 q = abs(p) - halfSize + r;
    return length(max(q, 0)) + min(max(q.x, q.y), 0) - r;
}
float merge(float a, float b, float k) {
    float t = saturate(0.5 + 0.5 * (b-a)/k);
    return lerp(b, a, t) - k*t*(1-t);
}
// Two lobes, separated at first, join with a smooth neck. After joining,
// the outer silhouette is a single continuous rounded rectangle.
float surface(float2 p) {
    float2 extent = size*0.5 - float2(6,7);
    float2 q = p - size*0.5 + float2(0,1);
    float2 pull = (pointer - size*0.5) / size;
    q -= 1.65 * hover * pull * exp(-dot(p-pointer,p-pointer)/2300.0);
    q -= 0.8 * velocity * sin(3.14159 * p.yx / size.yx);
    float r = 26.0 + 12.0*opening;
    float body = roundedBox(q, extent, r);
    if (opening > 0.001) {
        float seam = size.x * 0.155;
        float gap = 32*opening - 26;
        float a = (extent.x+seam-gap)*0.5;
        float b = (extent.x-seam-gap)*0.5;
        float left = roundedBox(q + float2(extent.x-a,0), float2(a,extent.y), r);
        float right = roundedBox(q - float2(extent.x-b,0), float2(b,extent.y), r);
        body = lerp(body,merge(left,right,14),smoothstep(0,0.36,opening));
    }
    return body;
}
float2 gradient(float2 p) {
    float2 e = float2(0.42,0);
    return float2(surface(p+e)-surface(p-e),surface(p+e.yx)-surface(p-e.yx))/0.84;
}
float3 readRGB(float2 uv, float2 spread, float lod) {
    float3 c = behind.SampleLevel(linearClamp, uv, lod).rgb;
    c.r = behind.SampleLevel(linearClamp, uv+spread, lod).r;
    c.b = behind.SampleLevel(linearClamp, uv-spread, lod).b;
    return c;
}
// The mip pyramid prefilters the original desktop. A separable [1 2 1]
// kernel over a continuous LOD gives an inexpensive, continuously variable frost.
float3 soften(float2 uv, float sigma) {
    float lod = max(0.0,log2(sigma*scale*1.18));
    float2 stepUV = 1.16*sigma/size;
    float3 c = 0;
    [unroll] for(int y=-1;y<=1;++y) {
        [unroll] for(int x=-1;x<=1;++x) {
            float w = (x==0?2:1)*(y==0?2:1);
            c += w*behind.SampleLevel(linearClamp,uv+float2(x,y)*stepUV,lod).rgb;
        }
    }
    return c/16;
}
float4 ps(float4 position : SV_Position) : SV_Target {
    float2 p = position.xy / scale;
    float d = surface(p);
    float aa = max(fwidth(d)*0.55, 0.35/scale);
    float coverage = 1-smoothstep(-aa,aa,d);
    float2 norm = gradient(p);
    float2 dir = norm / max(length(norm), 0.001);
    float inset = max(-d,0);
    // Elliptical meniscus: outward slope at the edge, essentially flat in the middle.
    float slope = 0.97 * pow(saturate(1-inset/21), 1.65);
    float3 N = normalize(float3(dir*slope, sqrt(max(0.002,1-slope*slope))));
    float2 uv = p / size;
    float2 Lpos = pointer + 18*velocity;
    float3 light = normalize(float3(Lpos - p, 84));
    float3 halfVector = normalize(light+float3(0,0,1));
    float3 bounce = normalize(float3(-light.xy,0.62));
    // The footprint never leaves this window's source texture, even at the corners.
    float2 offset = -N.xy * (25.0 + 4.5 * (1-N.z));
    float2 coord = (p + offset)/size;
    float2 spread = N.xy * (1.42*slope) / size;
    float3 soft = soften(coord,8+16*frost);
    float3 clear = readRGB(coord,spread,log2(max(1.0, scale*(1.0+1.8*frost))));
    float rim = 1-smoothstep(1,18,inset);
    float3 under = lerp(soft,clear,rim*(0.90-0.26*frost));
    float lum = dot(under,float3(0.2126,0.7152,0.0722));
    float3 sat = saturate(lerp(lum.xxx,under,1.4+0.4*frost));
    float3 tint = lerp(sat,1.0,0.10);
    float3 cool = lerp(float3(0.025,0.095,0.18),float3(0.89,0.97,1.0),lightTheme);
    float3 dye = lerp(cool,cool.bgr,0.22*(uv.x+uv.y)*0.5);
    // Adapt only beneath the readouts; leave the perimeter optically clear.
    float tintWeight = lerp(0.22+0.53*lum,0.19+0.56*(1-lum),lightTheme);
    float3 color = lerp(tint,dye,tintWeight*(1-0.86*rim));
    // Steeper sides in the corners make the lateral movement visible against lines.
    float bevel = exp(-abs(inset-5.0)*0.31);
    color *= 1-0.13*bevel;
    color += 0.13*bevel*saturate(dot(-dir,light.xy));
    float shine = pow(saturate(dot(N,halfVector)),73);
    float counter = pow(saturate(dot(N,bounce)),32);
    float glint = pow(saturate(dot(dir,light.xy)),3);
    float fresnel = pow(1-N.z,2);
    float rimLine = 1-smoothstep(0.35,1.42,inset);
    color *= 1 - (0.12+0.12*lightTheme)*exp(-abs(inset-2.6)*0.68);
    color += (0.055+0.34*rim)*shine + 0.26*counter + 0.11*fresnel;
    color = lerp(color,1.0,saturate(rimLine*(0.40+0.51*glint)+0.11*rim*glint));
    color *= 1-0.42*(1-smoothstep(0.0,0.75,inset));
    // A secondary meniscus follows the hovered control, independent of the glyphs.
    if (buttonX > 0 && p.y < 48) {
        float2 delta = p-float2(buttonX,27);
        float b = length(delta)-13;
        float2 bend = delta/max(0.01,length(delta));
        float band = exp(-abs(b)*0.85);
        float3 lens = readRGB(coord-bend*band*3/size,bend*band*0.5/size,1.7);
        color = lerp(color,lens,0.24*band);
        color += 0.07*saturate(-b) + 0.36*band*saturate(dot(bend,light.xy));
    }
    float sd = surface(p-float2(0,1.9));
    float shadow = (0.18*exp(-max(d,0)*1.5) + 0.15*exp(-max(sd,0)*0.48)
                    + 0.09*exp(-max(sd,0)*0.23)) * (1-coverage);
    shadow *= smoothstep(0,2.4,min(min(p.x,p.y),min(size.x-p.x,size.y-p.y)));
    return float4(saturate(color)*coverage+float3(0.02,0.07,0.15)*shadow,coverage+shadow);
}
