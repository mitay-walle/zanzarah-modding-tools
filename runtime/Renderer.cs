using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Text;
using System.Text.RegularExpressions;

namespace ZanUI {
public sealed class Renderer {
    readonly Skin skin;
    readonly Node root;
    readonly Dictionary<string,Node> ids=new Dictionary<string,Node>();
    readonly Dictionary<Node,int> scroll=new Dictionary<Node,int>();
    readonly List<Hit> hits=new List<Hit>();
    class Hit {public Predicate<Point> inside;public Rectangle full;public View view;public int row=-1;public Rectangle rect; public Action<Point> press; public Action<int> wheel; public bool drag;public bool vertical;public Action<int> adjust;}
    class View {public Node node;public Rectangle box;public int max,row=-1;}
    View active;
    Point origin;
    int initial;
    Hit pending;
    bool moved;
    public int Offset(string id){return scroll[Find(id)];}
    void Reveal(Hit hit){
        var v=hit.view;
        focus=hit.rect;
        if(v==null || hit.row<0)return;
        keys=true;
        v.node.selected=hit.row;
        Act(v.node.onChange);
        if(v.node.id!=null && Selected!=null)Selected(v.node.id,hit.row);
        var r=hit.full;
        int delta=r.Top<v.box.Top?r.Top-v.box.Top:Math.Max(0,r.Bottom-v.box.Bottom);
        scroll[v.node]=Limit(scroll[v.node]+delta,0,v.max);
        r.Offset(0,-delta);focus=Rectangle.Intersect(v.box,r);
    }
    void Mark(Rectangle row,bool chosen){
        if(chosen){
            Fill(row,unchecked((int)0xb2164853));
            Fill(R(row.Left,row.Top,3,row.Height),unchecked((int)0xff5fe6ed));
            using(var pen=new Pen(Color.FromArgb(110,206,214)))g.DrawRectangle(pen,Rectangle.Inflate(row,-1,-1));
        }else if(Hover(row) && popup==null)Fill(row,0x35458290);
    }
    Graphics g;
    Point mouse;
    readonly List<Rectangle> hoverAreas=new List<Rectangle>();
    bool Hover(Rectangle area){
        hoverAreas.Add(area);
        return area.Contains(mouse);
    }
    internal bool HoverChanged(Point from,Point to){
        if(tooltip!=null && from!=to)return true;
        foreach(var area in hoverAreas)
            if(area.Contains(from)!=area.Contains(to))return true;
        return false;
    }
    Rectangle focus;
    string tooltip;
    void DrawTooltip(Rectangle area){
        if(tooltip==null || popup!=null || pending!=null || capture!=null || !area.Contains(mouse))return;
        bool right=area.Right-mouse.X>=mouse.X-area.Left;
        int limit=Math.Min(310,(right?area.Right-mouse.X:mouse.X-area.Left)-36);
        int rows=(area.Height-20)/18;
        if(limit<24 || rows<1)return;
        var frames=skin.Get("FNT000").Frames;
        var lines=new List<string>();
        int width=0;
        string remaining=tooltip.Trim();
        if(remaining.Length>512)remaining=remaining.Substring(0,509)+"...";
        while(remaining.Length>0 && lines.Count<rows){
            int pixels=0,end=0,space=-1;
            foreach(byte b in Encoding.GetEncoding(root.codePage).GetBytes(remaining)){
                if(b==10)break;
                int advance=b>=32 && b-32<frames.Count?frames[b-32].Width:0;
                if(pixels+advance>limit){if(space>0)end=space;break;}
                if(b==32)space=end;
                pixels+=advance;end++;
            }
            if(end==0)return;
            width=Math.Max(width,pixels);
            lines.Add(remaining.Substring(0,end).TrimEnd());
            remaining=remaining.Substring(end).TrimStart();
        }
        int height=lines.Count*18+12;
        var box=R(right?mouse.X+14:mouse.X-14-width-16,Limit(mouse.Y+12,area.Top+4,area.Bottom-height-4),width+16,height);
        Fill(box,unchecked((int)0xff080e12));
        Inset(box);
        for(int i=0;i<lines.Count;i++)Text(lines[i],R(box.X+8,box.Y+6+i*18,width,18),"FNT000",false);
    }
    bool keys;
    public Action<string,int> Selected;
    public void Restore(string id,int row){
        Node n;
        if(!ids.TryGetValue(id,out n) || row<0)return;
        int count=n.type=="list"?n.children.Length:n.type=="scrollRect"?n.children[0].children.Length:0;
        if(row>=count)return;
        n.selected=row;
        if(n.type=="list" && n.pageSize>0)n.value=row/n.pageSize;
        scroll[n]=(n.pageSize>0?row%n.pageSize:row)*n.rowHeight;
    }
    static Point Center(Rectangle r){return new Point(r.X+r.Width/2,r.Y+r.Height/2);}
    bool Selectable(Hit h){return h.press!=null && h.rect.Height>=8 && h.rect.Width>=8 && (h.adjust!=null || h.rect.Height<root.height);}
    public void Key(int key){
        if(key>=37 && key<=40)key=new[]{65,87,68,83}[key-37];
        if(key==27){Input(mouse,false,false,0,true);keys=false;return;}
        int dx=key==65?-1:key==68?1:0,dy=key==87?-1:key==83?1:0;
        Hit here=keys?hits.Find(h=>Selectable(h)&&h.rect==focus):null;
        if(here!=null && here.row>=0)here=hits.FindLast(h=>h.rect==focus && h.row==here.row && h.view==here.view && h.press!=null)??here;
        if(here!=null && (key==13 || key==32)){
            if(here.adjust!=null)return;
            here.press(Center(focus));return;
        }
        if(here!=null && here.adjust!=null){
            int dir=here.vertical?dy:dx;
            if(dir!=0){here.adjust(dir);return;}
        }
        if(here!=null && here.view!=null && here.row>=0 && dy!=0){
            Hit next=hits.Find(h=>h.view==here.view && h.row==here.row+dy && h.press!=null);
            if(next!=null){Reveal(next);return;}
        }
        var from=Center(focus);
        double best=double.MaxValue;Hit target=null;
        foreach(var hit in hits){
            if(!Selectable(hit))continue;
            if(here==null){target=hit;break;}
            var p=Center(hit.rect);int x=p.X-from.X,y=p.Y-from.Y;
            if(x*dx+y*dy<=0 || (dx!=0 && hit.rect.Left<=from.X && from.X<hit.rect.Right) || (dy!=0 && hit.rect.Top<=from.Y && from.Y<hit.rect.Bottom))continue;
            int side=dx!=0?Math.Abs(x)>0 && from.Y>=hit.rect.Top && from.Y<hit.rect.Bottom?0:Math.Abs(y):
                from.X>=hit.rect.Left && from.X<hit.rect.Right?0:Math.Abs(x);
            double distance=Math.Abs(dx*x+dy*y)+side*3;
            if(distance<best){best=distance;target=hit;}
        }
        if(target!=null){keys=true;Reveal(target);}
        else if(dy!=0 && here!=null){
            foreach(var h in hits)if(h.wheel!=null && h.rect.Contains(from)){h.wheel(-dy);break;}
        }
    }
    Hit capture;
    Node popup;
    Predicate<Point> inside=p=>true;
    readonly List<KeyValuePair<Predicate<Point>,Node>> menus=new List<KeyValuePair<Predicate<Point>,Node>>();
    void Record(Node n,Rectangle r){
        if(Painted!=null)Painted(n,r);
        if(n.menu!=null && n.menu.Length>0){var clip=inside;menus.Add(new KeyValuePair<Predicate<Point>,Node>(p=>r.Contains(p)&&clip(p),n));}
    }
    public void RightClick(Point p){
        pending=null;capture=null;keys=false;
        if(popup!=null){popup=null;return;}
        var n=menus.FindLast(pair=>pair.Key(p)).Value;
        if(n==null)return;
        popup=new Node{options=n.menu,actions=n.actions};first=0;
        popRect=R(p.X,p.Y,184,0);
    }
    Rectangle popRect;
    int first;
    public bool Closed;
    public event Action<string,int> Changed;
    public Node Find(string id){return ids[id];}
    public Action<Node,Rectangle> Painted;
    public Renderer(Skin s,Node n){n.Localize(n.locale);skin=s;root=n;Register(n);}
    void Register(Node n){
        if(n.id!=null) ids.Add(n.id,n);
        scroll[n]=0;
        foreach(var c in n.children)Register(c);
    }
    static int Limit(int x,int a,int b){return Math.Max(a,Math.Min(x,b));}
    static Rectangle R(int x,int y,int w,int h){return new Rectangle(x,y,Math.Max(0,w),Math.Max(0,h));}
    void Hot(Rectangle r,Action<Point> press,bool drag=false,Action<int> wheel=null){
        var full=r;r.Intersect(Rectangle.Round(g.ClipBounds));
        hits.Add(new Hit{inside=inside,rect=r,full=full,view=active,row=active==null?-1:active.row,press=press,drag=drag,wheel=wheel});
    }
    public void Input(Point p,bool down,bool held,int wheel,bool escape){
        if(down || wheel!=0)keys=false;
        mouse=p;
        if(!held)capture=null;
        if(escape)pending=null;
        if(pending!=null){
            var v=pending.view;
            moved|=Math.Abs(p.Y-origin.Y)>=4 || Math.Abs(p.X-origin.X)>=4;
            if(moved)scroll[v.node]=Limit(initial+origin.Y-p.Y,0,v.max);
            if(!held){
                var item=pending;pending=null;
                if(!moved && item.press!=null){Reveal(item);item.press(p);}
            }
            return;
        }
        if(escape){if(popup!=null)popup=null;else Closed=true;return;}
        if(held && capture!=null){capture.press(p);return;}
        for(int i=hits.Count-1;i>=0;i--){
            Hit h=hits[i]; if(!h.inside(p)||!h.rect.Contains(p))continue;
            if(wheel!=0 && h.wheel!=null){h.wheel(wheel);return;}
            if(down && !h.drag && h.view!=null){
                pending=h;initial=scroll[h.view.node];origin=p;moved=false;return;
            }
            if(down && h.press!=null){if(h.drag)capture=h;if(h.adjust!=null){focus=h.rect;keys=true;}h.press(p);return;}
        }
    }
    void Change(Node n,int v){
        n.value=v;
        if(Changed!=null)Changed(n.id??n.type,v);
        Act(n.onChange);
    }
    int depth;
    void Act(string action){
        if(String.IsNullOrEmpty(action)||depth>=8)return;
        depth++;
        try{
            var parts=action.Split(':');Node target;int amount;
            if(parts.Length>=2 && ids.TryGetValue(parts[1],out target)){
                switch(parts[0]){
                case "toggle":target.hidden=!target.hidden;return;
                case "hide":target.hidden=true;return;
                case "set":
                    if(parts.Length==3 && int.TryParse(parts[2],out amount)){
                        amount=Limit(amount,target.min,target.max);
                        if(amount!=target.value)Change(target,amount);
                    }
                    return;
                }
            }
            Dispatch(action);
        }finally{depth--;}
    }
    void Dispatch(string action){
        if(action=="close")Closed=true;
        else if(action!=null && action.StartsWith("show:") && ids.ContainsKey(action.Substring(5)))Find(action.Substring(5)).hidden=false;
        else if(action!=null && action.StartsWith("tab:")){
            var a=action.Split(':');int i;Node t;
            if(a.Length==3 && ids.TryGetValue(a[1],out t) && t.type=="tabs" && int.TryParse(a[2],out i))
                Change(t,Limit(i,0,t.options.Length-1));
        } else if(action!=null && Changed!=null)Changed(action,1);
    }
    void Fill(Rectangle r,int argb){using(var b=new SolidBrush(Color.FromArgb(argb)))g.FillRectangle(b,r);}
    void Draw(string sheet,int idx,Rectangle dst,int border=0){
        var s=skin.Get(sheet);
        if(idx<0 || idx>=s.Frames.Count)return;
        var src=s.Frames[idx];
        int k=Math.Min(border,Math.Min(Math.Min(src.Width,src.Height),Math.Min(dst.Width,dst.Height))/2);
        if(k==0){g.DrawImage(s.Image,dst,s.Pixels(src),GraphicsUnit.Pixel);return;}
        int[] x={0,k,dst.Width-k,dst.Width},y={0,k,dst.Height-k,dst.Height};
        int[] u={0,k,src.Width-k,src.Width},v={0,k,src.Height-k,src.Height};
        for(int i=0;i<3;i++)for(int j=0;j<3;j++)
            if(x[i+1]>x[i] && y[j+1]>y[j])
                g.DrawImage(s.Image,R(dst.X+x[i],dst.Y+y[j],x[i+1]-x[i],y[j+1]-y[j]),
                    s.Pixels(R(src.X+u[i],src.Y+v[j],u[i+1]-u[i],v[j+1]-v[j])),GraphicsUnit.Pixel);
    }
    // Keep a bounded set of transparent text runs at the current integer display scale.
    sealed class Label { public int width; public Bitmap image; }
    readonly Dictionary<Tuple<string,int,string,int,int>,Label> labels=new Dictionary<Tuple<string,int,string,int,int>,Label>();
    int labelPixels,labelScale;
    internal void ClearLabels(){
        foreach(var line in labels.Values)line.image.Dispose();
        labels.Clear();labelPixels=0;
    }
    void PaintLabel(Label line,Rectangle box,bool center){
        int left=box.Left+(center?Math.Max(0,(box.Width-line.width)/2):0);
        g.DrawImage(line.image,R(left,box.Top,Math.Min(line.width,box.Width),box.Height),
            R(0,0,line.image.Width,line.image.Height),GraphicsUnit.Pixel);
    }
    int Text(string text,Rectangle box,string font="FNT000",bool center=true,string tint=null){
        var s=skin.Get(font);
        text=text??"";
        // Managed captions have Unicode strings, not native FBS byte pairs.
        if(Regex.IsMatch(text,@"[一-鿿]") && box.Width>0 && box.Height>0){
            // The pause menu and UX captions reuse the deployed HD glyphs.
            int style=font=="FNT003"?3:font=="FNT001"?1:font=="FNT002"?2:0;
            int[] slots=Array.ConvertAll(text.ToCharArray(),Game.HanSlot);
            if(Array.TrueForAll(slots,id=>id>=0)){
                int size=Math.Min(style==1?20:16,Math.Min(box.Height,box.Width/text.Length));
                int x=box.X+(center?(box.Width-size*text.Length)/2:0);
                int y=box.Y+(box.Height-size)/2;
                using(var focus=style==3?new System.Drawing.Imaging.ImageAttributes():null){
                    if(focus!=null){
                        style=0;
                        focus.SetColorMatrix(new System.Drawing.Imaging.ColorMatrix{
                            Matrix00=1.5f,Matrix10=-.08f,Matrix30=-.42f,Matrix11=.94f,Matrix31=.06f,Matrix22=.73f,Matrix32=.27f});
                    }
                    foreach(int id in slots){
                        var sheet=skin.Get("CH"+style+(id/96).ToString("D3"));
                        var src=sheet.Frames[id%96];
                        g.DrawImage(sheet.Image,new Rectangle(x,y,size,size),src.X,src.Y,src.Width,src.Height,GraphicsUnit.Pixel,focus);
                        x+=size;
                    }
                }
                return size*text.Length;
            }
            using(var face=new Font("Microsoft YaHei",Math.Max(1,Math.Min(15,Math.Min(box.Height-1,box.Width/(float)text.Length))),FontStyle.Regular,GraphicsUnit.Pixel))
            using(var format=new StringFormat(StringFormat.GenericTypographic)){
                format.Alignment=center?StringAlignment.Center:StringAlignment.Near;
                format.LineAlignment=StringAlignment.Center;
                format.FormatFlags|=StringFormatFlags.NoWrap;
                var state=g.Save();
                g.TextRenderingHint=System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                g.DrawString(text,face,Brushes.White,box,format);
                int advance=(int)Math.Ceiling(g.MeasureString(text,face,box.Width,format).Width);
                g.Restore(state);
                return Math.Min(box.Width,advance);
            }
        }
        var key=Tuple.Create(font,root.codePage,text,box.Width,box.Height);
        Label cached;
        if(tint==null && labels.TryGetValue(key,out cached)){
            PaintLabel(cached,box,center);
            return cached.width;
        }
        var bytes=Encoding.GetEncoding(root.codePage).GetBytes(text);
        int width=0;
        foreach(int b in bytes)if(b>=32 && b-32<s.Frames.Count)width+=s.Frames[b-32].Width;
        int visible=Math.Min(width,box.Width);
        int scale=labelScale;
        long cost=(long)visible*box.Height*scale*scale;
        if(tint==null && scale>0 && visible>0 && visible<=4096 && box.Height>0 && box.Height<=1024 && cost<=524288 && text.Length<=512 &&
           s.Frames.TrueForAll(f=>f.Height<=box.Height)){
            if(labels.Count>=256 || labelPixels+cost>2097152)ClearLabels();
            cached=new Label{width=width,image=new Bitmap(visible*scale,box.Height*scale,System.Drawing.Imaging.PixelFormat.Format32bppPArgb)};
            using(var canvas=Graphics.FromImage(cached.image)){
                canvas.InterpolationMode=InterpolationMode.NearestNeighbor;
                canvas.PixelOffsetMode=PixelOffsetMode.Half;
                canvas.ScaleTransform(scale,scale);
                int pos=0;
                foreach(int b in bytes){
                    if(b<32 || b-32>=s.Frames.Count)continue;
                    var glyph=s.Frames[b-32];int advance=glyph.Width;glyph.Width--;
                    if(pos+advance>visible)break;
                    if(glyph.Width>0)canvas.DrawImage(s.Image,R(pos,(box.Height-glyph.Height)/2,glyph.Width,glyph.Height),s.Pixels(glyph),GraphicsUnit.Pixel);
                    pos+=advance;
                }
            }
            labels.Add(key,cached);labelPixels+=(int)cost;
            PaintLabel(cached,box,center);
            return width;
        }
        using(var ink=tint==null?null:new System.Drawing.Imaging.ImageAttributes()){
            if(ink!=null){
                var c=ColorTranslator.FromHtml(tint);
                ink.SetColorMatrix(new System.Drawing.Imaging.ColorMatrix{Matrix00=c.R/255f,Matrix11=c.G/255f,Matrix22=c.B/255f});
            }
            int x=box.X+(center?Math.Max(0,(box.Width-width)/2):0);
            foreach(int b in bytes){
                if(b<32 || b-32>=s.Frames.Count)continue;
                var src=s.Frames[b-32];int step=src.Width;src.Width--;
                if(x+step>box.Right)break;
                if(src.Width>0){
                    var dst=R(x,box.Y+(box.Height-src.Height)/2,src.Width,src.Height);
                    var px=s.Pixels(src);
                    if(ink==null)g.DrawImage(s.Image,dst,px,GraphicsUnit.Pixel);
                    else g.DrawImage(s.Image,dst,px.X,px.Y,px.Width,px.Height,GraphicsUnit.Pixel,ink);
                }
                x+=step;
            }
        }
        return width;
    }
    // Use a single x-height per sheet so capitals, tails and hover changes
    // do not move individual captions. Exclude the dark outline and shadow.
    readonly Dictionary<string,float> optical=new Dictionary<string,float>();
    float LowercaseCenter(string font){
        float offset;
        if(optical.TryGetValue(font,out offset))return offset;
        var sheet=skin.Get(font);
        var centers=new List<float>();
        foreach(char ch in "xenoasu"){
            if(ch-32>=sheet.Frames.Count)continue;
            var frame=sheet.Frames[ch-32];frame.Width--;
            var r=sheet.Pixels(frame);
            int top=r.Bottom,bottom=r.Top;
            for(int y=r.Top;y<r.Bottom;y++)for(int x=r.Left;x<r.Right;x++){
                var c=sheet.Image.GetPixel(x,y);
                if(c.A<128 || Math.Max(c.R,Math.Max(c.G,c.B))<80)continue;
                top=Math.Min(top,y);bottom=Math.Max(bottom,y+1);
            }
            if(bottom>top)centers.Add((r.Top+r.Bottom-top-bottom)/(2f*sheet.Scale));
        }
        centers.Sort();
        return optical[font]=centers.Count==0?0:centers[centers.Count/2];
    }
    internal void ButtonProgress(Graphics graphics,Rectangle track,int percent){
        g=graphics;
        Fill(track,unchecked((int)0xff040809));
        track.Width=(track.Width*percent+50)/100;
        if(track.Width>0)Fill(track,unchecked((int)0xff55ced6));
    }
    internal void Tab(Graphics graphics,Rectangle rect,Point cursor,string text){
        g=graphics;mouse=cursor;hits.Clear();hoverAreas.Clear();
        using(var transform=g.Transform)labelScale=Math.Max(1,(int)Math.Round(transform.Elements[3]));
        Button(rect,text,()=>{},false,true);
    }
    void Button(Rectangle r,string t,Action act,bool on=false,bool fit=false){
        bool hot=act!=null && popup==null && Hover(r);
        Draw("BTN000",hot||on?1:0,Rectangle.Inflate(r,2,0),10);
        string font=hot||on?"FNT003":"FNT000";
        int h=skin.Get(font).Frames[0].Height;
        float dy=LowercaseCenter(font)+(r.Height-h)/2f-(r.Height-h)/2;
        var state=g.Save();
        g.TranslateTransform(0,(float)Math.Round(dy*Math.Max(1,labelScale))/Math.Max(1,labelScale));
        if(fit){
            var frames=skin.Get(font).Frames;
            int width=0;
            foreach(int b in Encoding.GetEncoding(root.codePage).GetBytes(t)){
                if(b>=32 && b-32<frames.Count)width+=frames[b-32].Width;
            }
            if(width>r.Width-8){
                g.TranslateTransform(r.X+4,0);g.ScaleTransform((float)(r.Width-8)/width,1);
                r.X=0;r.Width=width;
            }
        }
        Text(t,r,font);
        g.Restore(state);
        if(act!=null)Hot(r,p=>act());else Fill(r,0x77000000);
    }
    // A named root can be hidden or shown by a layout action.
    internal bool StaticBackground { get { return root.id==null; } }
    bool prepared;
    Rectangle WindowBox(Rectangle area){
        return R(area.X+(area.Width-root.width)/2,area.Y+(area.Height-root.height)/2,root.width,root.height);
    }
    void WindowBackground(Node n,Rectangle box){
        Fill(box,unchecked((int)0xf5080e14));
        if(n.type=="panel" && n.sheet==null)Inset(box);else Draw(n.sheet??"STD000",n.index,box,64);
    }
    internal void Background(Graphics graphics,Rectangle area){
        g=graphics;
        try{
            g.InterpolationMode=InterpolationMode.NearestNeighbor;
            g.PixelOffsetMode=PixelOffsetMode.Half;
            g.SetClip(area);
            Fill(area,root.opacity<<24);
            var box=WindowBox(area);
            g.SetClip(box,CombineMode.Intersect);
            if(!root.hidden)WindowBackground(root,box);
        }finally{g=null;}
    }
    public void Render(Graphics graphics,Rectangle area,Point cursor){
        Render(graphics,area,cursor,false);
    }
    internal void Render(Graphics graphics,Rectangle area,Point cursor,bool backgroundReady){
        prepared=backgroundReady;
        using(var matrix=graphics.Transform){
            float[] m=matrix.Elements;
            int scale=m[0]==m[3] && m[0]==(int)m[0] && m[0]<=4 && m[1]==0 && m[2]==0?(int)m[0]:0;
            if(scale!=labelScale){ClearLabels();labelScale=scale;}
        }
        g=graphics;mouse=cursor;hits.Clear();menus.Clear();hoverAreas.Clear();
        var state=g.Save();
        try{
            g.InterpolationMode=InterpolationMode.NearestNeighbor;g.PixelOffsetMode=PixelOffsetMode.Half;
            g.SetClip(area);
            if(!prepared)Fill(area,root.opacity<<24);
            Hot(area,p=>Closed=true);
            var box=WindowBox(area);
            Hot(box,p=>{});
            tooltip=null;
            Paint(root,box);
            if(popup!=null){
                hits.Clear();
                var n=popup;popRect.Width=Math.Min(area.Width,popRect.Width);popRect.X=Limit(popRect.X,area.Left,area.Right-popRect.Width);
                int visible=Math.Min(n.options.Length,Math.Min(7,area.Height/24));
                int y=Limit(popRect.Bottom,area.Y,area.Bottom-visible*24);
                Hot(area,p=>popup=null,false,d=>first=Limit(first-d,0,n.options.Length-visible));
                for(int i=0;i<visible;i++){
                    int j=i+first;var row=R(popRect.X,y+24*i,popRect.Width,24);
                    Fill(row,unchecked((int)0xff080e12));
                    Text(n.options[j],row,Hover(row)?"FNT003":"FNT000");
                    Hot(row,p=>{popup=null;if(n.actions!=null)Act(n.actions[j]);else Change(n,j);});
                }
            }
            if(keys){
                var match=hits.Find(h=>Selectable(h)&&Math.Abs(h.rect.Left-focus.Left)<=1 && Math.Abs(h.rect.Right-focus.Right)<=1 && Math.Abs(h.rect.Top-focus.Top)<=1 && Math.Abs(h.rect.Bottom-focus.Bottom)<=1);
                if(match!=null)focus=match.rect;else{
                    var firstHit=hits.Find(Selectable);
                    if(firstHit!=null)focus=firstHit.rect;
                }
                using(var pen=new Pen(Color.FromArgb(118,240,255),2))
                    g.DrawRectangle(pen,Rectangle.Inflate(focus,-1,-1));
            }
            // Mouse hover and keyboard focus can belong to different rows.
            DrawTooltip(area);
        }finally{g.Restore(state);g=null;}
    }
    void Flow(Node n,Rectangle r,bool horizontal){
        int free=(horizontal?r.Width:r.Height)-n.gap*(n.children.Length-1),flex=0;
        foreach(var c in n.children){if(c.type=="floating"){free+=n.gap;continue;}int k=horizontal?c.width:c.height;if(k==0)flex++;else free-=k;}
        foreach(var c in n.children){
            if(c.type=="floating")continue;
            int k=horizontal?c.width:c.height;
            if(k==0){k=Math.Max(0,free/flex--);free-=k;}
            var cell=horizontal?R(r.X,r.Y,k,c.height==0?r.Height:c.height):R(r.X,r.Y,c.width==0?r.Width:c.width,k);
            if(active!=null && active.node.type=="scrollRect" && active.node.children[0]==n){
                active.row=Array.IndexOf(n.children,c);
                Mark(cell,active.row==active.node.selected);
                Hot(cell,p=>{});
            }
            Paint(c,cell);
            if(horizontal)r.X+=k+n.gap;else r.Y+=k+n.gap;
        }
    }
    // Sample the plain edge segments of STD000 for small inset frames.
    void Inset(Rectangle box){
        var sheet=skin.Get("STD000");var bmp=sheet.Image;
        foreach(int i in new[]{0,1}){
            int x=i==0?box.Left:box.Right-2,y=i==0?box.Top:box.Bottom-2;
            g.DrawImage(bmp,R(x,box.Top,2,box.Height),sheet.Pixels(R(i*(bmp.Width/sheet.Scale-2),202,2,6)),GraphicsUnit.Pixel);
            g.DrawImage(bmp,R(box.Left,y,box.Width,2),sheet.Pixels(R(260,i*(bmp.Height/sheet.Scale-2),6,2)),GraphicsUnit.Pixel);
        }
    }
    void Floating(Node n,Rectangle area){
        if(n.hidden)return;
        int w=Math.Min(n.width,area.Width),h=Math.Min(n.collapsed?36:n.height,area.Height);
        int x=area.X+Limit(n.x,0,area.Width-w),y=area.Y+Limit(n.y,0,area.Height-h);
        var r=R(x,y,w,h);
        Record(n,r);
        Hot(r,p=>{});
        Fill(r,unchecked((int)0xff091119));Draw(n.sheet??"STD000",n.index,r,32);
        var head=R(x+4,y+2,w-8,32);
        Button(R(head.X,y+2,36,32),n.collapsed?"+":"-",()=>n.collapsed=!n.collapsed);
        Text(n.text,R(x+42,y+2,w-80,32));
        Point? start=null;
        Hot(R(x+42,y+2,w-80,32),p=>{
            if(start==null)start=p;
            n.x=Limit(x-area.X+p.X-start.Value.X,0,area.Width-w);
            n.y=Limit(y-area.Y+p.Y-start.Value.Y,0,area.Height-h);
        },true);
        var close=R(r.Right-36,y+2,31,30);
        Draw("BTN002",Hover(close)?25:24,close);
        Hot(close,p=>n.hidden=true);
        if(n.collapsed)return;
        var body=R(x+10,y+35,w-20,h-52);
        if(body.Width>0 && body.Height>0){
            var clip=g.Save();g.SetClip(body,CombineMode.Intersect);
            Group(n,body,false);g.Restore(clip);
        }
        if(!n.resizable)return;
        var grip=R(r.Right-20,r.Bottom-20,20,20);
        for(int i=4;i<=14;i+=5)g.DrawLine(Pens.Wheat,r.Right-i,r.Bottom-3,r.Right-3,r.Bottom-i);
        Hot(grip,p=>{
            n.width=Limit(p.X-x+6,168,area.Right-x);
            n.height=Limit(p.Y-y+6,80,area.Bottom-y);
        },true);
    }
    void Group(Node n,Rectangle r,bool horizontal){
        Flow(n,r,horizontal);
        foreach(var child in n.children)if(child.type=="floating")Floating(child,r);
    }
    void Bar(Rectangle r,int value,int max,Action<int> set,int step=1){
        Fill(r,0x66000000);
        int travel=Math.Max(1,r.Height-18);
        int y=r.Y+(max>0?(int)((long)travel*value/max):0);
        if(max>0){
            Draw("SLD000",Hover(r)?4:3,R(r.X,y,r.Width,18));
            Hot(r,p=>set(Limit((int)((long)(p.Y-r.Y-9)*max/travel),0,max)),true);
            var bar=hits[hits.Count-1];bar.vertical=true;
            bar.adjust=dir=>set(Limit(value+dir*step,0,max));
        }
    }
    void Paint(Node n,Rectangle box){
        if(n.hidden || box.Width<1 || box.Height<1 || !g.IsVisible(box))return;

        var saved=g.Save();g.SetClip(box,CombineMode.Intersect);
        if(n.type=="window" || n.type=="panel"){
            if(!prepared || n!=root)WindowBackground(n,box);
        }
        var previous=inside;
        if(n.type=="mask" && n.shape=="ellipse"){
            using(var path=new GraphicsPath()){path.AddEllipse(box);g.SetClip(path,CombineMode.Intersect);}
            inside=p=>{
                double a=(2.0*(p.X-box.X)+1)/box.Width-1,b=(2.0*(p.Y-box.Y)+1)/box.Height-1;
                return a*a+b*b<=1 && previous(p);
            };
        }
        var visibleBox=Rectangle.Intersect(box,Rectangle.Round(g.ClipBounds));
        if(!String.IsNullOrWhiteSpace(n.tooltip) && Hover(visibleBox) && inside(mouse))tooltip=n.tooltip;
        Record(n,visibleBox);
        var r=Rectangle.Inflate(box,-n.pad,-n.pad);
        if(r.Width<=0 || r.Height<=0){inside=previous;g.Restore(saved);return;}
        int x=r.X,y=r.Y,w=r.Width,h=r.Height;
        Node bound=n.bind==null?n:Find(n.bind);
        int value=Limit(bound.value,n.min,n.max);
        double ratio=(double)(value-n.min)/(n.max-n.min);
        int current=Limit(n.value,0,n.options.Length-1);
        switch(n.type){
        case "mask":case "window":case "panel":case "column":case "row":if(!n.collapsed)Group(n,r,n.type=="row");break;
        case "floating":Floating(n,r);break;
        case "collapseTitle":Button(r,(bound.collapsed?"+  ":"-  ")+n.text,()=>bound.collapsed=!bound.collapsed);break;
        case "resizeToggle":
            Draw("SLD000",(bound.resizable?5:3)+(Hover(r)?1:0),R(x,y+(h-22)/2,20,22));
            Text(n.text,R(x+25,y,w-25,h),"FNT000",false);
            Hot(r,p=>bound.resizable=!bound.resizable);break;
        case "overlay":Fill(r,n.opacity<<24);foreach(var c in n.children)Paint(c,r);break;
        case "title":case "text":Text(n.text,r,n.font??(n.type=="title"?"FNT001":"FNT000"),n.align!="left");break;
        case "richText":
            foreach(Match m in Regex.Matches(n.text??"",@"\[(link=([^\]]+)|accent|color=#[a-fA-F0-9]{6})\](.*?)\[/(\w+)\]|[^\[]+|\[")){
                bool link=m.Groups[2].Success;
                string t=m.Groups[3].Success?m.Groups[3].Value:m.Value;
                string action=m.Groups[2].Value;
                string tag=m.Groups[1].Value;
                string tint=tag.StartsWith("color=",StringComparison.Ordinal)?tag.Substring(6):null;
                int width=Text(t,R(x,y,r.Right-x,h),tint!=null?(n.font??"FNT002"):m.Groups[1].Success?"FNT003":(n.font??"FNT000"),false,tint);
                if(link){var a=R(x,y,width,h);Fill(R(x,y+h/2+8,width,1),unchecked((int)0xff52acae));Hot(a,p=>Act(action));}
                x+=width;
            }break;
        case "button":
            if(n.disabled)Button(r,n.text,null);
            else Button(r,n.text,()=>Act(n.action??n.id));
            break;
        case "close":Draw("BTN002",Hover(r)?25:24,r);Hot(r,p=>Closed=true);break;
        case "separator":
            Fill(n.vertical?R(x+w/2,y,1,h):R(x,y+h/2,w,1),unchecked((int)0xff877959));break;
        case "icon":case "item":
            int size=Math.Min(w,h);
            Draw(n.sheet??"ITM000",n.index,R(x,y,size,size));
            if(n.type=="item"){
                Text(n.text,R(x+size+8,y,w-size-56,h),"FNT000",false);
                Text("x"+n.count,R(r.Right-52,y,52,h),"FNT003");
            }
            if(n.action!=null)Hot(r,p=>Act(n.action));break;
        case "toggle":
            Draw("SLD000",(n.value==0?3:5)+(Hover(r)?1:0),R(x,y+(h-22)/2,20,22));
            Text(n.text,R(x+25,y,w-25,h),"FNT000",false);Hot(r,p=>Change(n,n.value==0?1:0));break;
        case "tabs":case "toggleGroup":
            bool tabs=n.type=="tabs";
            int span=tabs?Math.Min(124,w/n.options.Length):w/n.options.Length;
            int left=x+(w-span*n.options.Length)/2;
            for(int i=0;i<n.options.Length;i++){
                int j=i;
                Button(R(left+j*span,y,span,tabs?36:h),n.options[j],()=>Change(n,j),j==current);
            }
            if(tabs)Paint(n.children[current],R(x,y+36+n.gap,w,h-36-n.gap));break;
        case "slider":
            Draw("SLD000",0,R(x,y+(h-22)/2,w,22),8);
            Draw("SLD000",Hover(r)?2:1,R(x+(int)(ratio*(w-18)),y+(h-22)/2,18,22));
            Hot(r,p=>Change(bound,Limit(n.min+(int)Math.Round((p.X-x-9.0)/Math.Max(1,w-18)*(n.max-n.min)/n.step)*n.step,n.min,n.max)),true);
            hits[hits.Count-1].adjust=dir=>Change(bound,Limit(bound.value+dir*n.step,n.min,n.max));break;
        case "progress":
            Fill(r,unchecked((int)0xff625a49));r.Inflate(-2,-2);Fill(r,unchecked((int)0xff040809));
            int height=(int)(r.Height*ratio);
            Fill(n.vertical?R(r.X,r.Bottom-height,r.Width,height):R(r.X,r.Y,(int)(r.Width*ratio),r.Height),unchecked((int)0xff318792));break;
        case "dropdown":
            Button(r,n.options[current]+"   v",()=>{popup=n;popRect=r;first=0;});break;
        case "scrollbar":Bar(r,value-n.min,n.max-n.min,v=>Change(bound,n.min+v),n.step);break;
        case "scrollRect":case "list":
            bool list=n.type=="list";
            int start=list && n.pageSize>0?Limit(n.value,0,(n.children.Length-1)/n.pageSize)*n.pageSize:0;
            int len=list && n.pageSize>0?Math.Min(n.pageSize,n.children.Length-start):n.children.Length;
            int total=list?len*n.rowHeight:Math.Max(n.contentHeight,n.children[0].height);
            int max=Math.Max(0,total-h);
            int offset=scroll[n]=Limit(scroll[n],0,max);

            // Register before clipping the content so the scrollbar and gutter
            // take wheel input too. Later child hits still win for dragging.
            if(max>0)Hot(r,null,false,d=>scroll[n]=Limit(scroll[n]-d*n.rowHeight,0,max));
            if(max>0){w-=24;Bar(R(r.Right-18,y,18,h),offset,max,v=>scroll[n]=v,n.rowHeight);}
            var outer=active;
            active=new View{node=n,box=R(x,y,w,h),max=max};
            g.SetClip(active.box,CombineMode.Intersect);
            Hot(active.box,null);
            if(list){
                for(int i=Math.Max(0,offset/n.rowHeight-1);i<len && i*n.rowHeight<h+offset+n.rowHeight;i++){
                    var row=R(x,y+i*n.rowHeight-offset,w,n.rowHeight);
                    if(i%2==0)Fill(row,0x14398693);
                    active.row=start+i;
                    Mark(row,n.selected==start+i);
                    Hot(row,p=>{});
                    Paint(n.children[start+i],row);
                }
            }else Paint(n.children[0],R(x,y-offset,w,Math.Max(total,h)));
            active=outer;
            break;
        case "pagination":
            int pages=bound.pageSize>0?Math.Max(1,(bound.children.Length+bound.pageSize-1)/bound.pageSize):Math.Max(n.count,1);
            int page=Limit(bound.value,0,pages-1);
            int bw=Math.Min(110,w/3);
            Action<int> go=v=>{scroll[bound]=0;Change(bound,v);};
            Button(R(x,y,bw,h),"<",page>0?(Action)(()=>go(page-1)):null);
            Text((page+1)+" / "+pages,r);
            Button(R(r.Right-bw,y,bw,h),">",page+1<pages?(Action)(()=>go(page+1)):null);break;
        }
        inside=previous;g.Restore(saved);
    }
}
}
