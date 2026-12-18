using System;
using System.IO;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
namespace ZanUI {
public static class Game {
    static readonly string root=Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,".."));
    static readonly string layout=Path.Combine(root,@"Configs\ZanUI\Overview.json");
    // Published UX packages supplied the whole window. Keep that layout on upgrades.
    static readonly string legacyMenu=Path.Combine(root,@"Configs\ZanUI\Mods.json");
    static readonly string mods=File.Exists(legacyMenu)?legacyMenu:Path.Combine(root,@"Configs\ZanUI\Menu.json");
    // One tab to the left of the keyboard in the 640 x 480 settings layout.
    static readonly Rectangle modTab=new Rectangle(476,3,36,29);
    static bool modHover,openOverview;
    static Bitmap modIdle,modActive;
    static Bitmap TabImage(string name){
        using(var stream=typeof(Game).Assembly.GetManifestResourceStream(name))
        using(var image=new Bitmap(stream))return new Bitmap(image);
    }
    static void DrawModTab(Graphics g,bool active){
        g.InterpolationMode=InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode=PixelOffsetMode.Half;
        g.DrawImage(active?modActive:modIdle,modTab);
    }
    // Match the deployed text database, independent of OS and Steam settings.
    static string Language(string folder){
        try{
            string choice=Path.Combine(folder,@"Configs\Localization\interface.txt");
            if(File.Exists(choice) && new FileInfo(choice).Length<=64){
                string tag=File.ReadAllText(choice).Trim().Replace('_','-').ToLowerInvariant();
                if(Regex.IsMatch(tag,@"\A[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}\z"))return tag;
            }
            var file=new FileInfo(Path.Combine(folder,@"Data\_fb0x02.fbs"));
            if(file.Exists && file.Length<=16777216){
                string text=System.Text.Encoding.GetEncoding(1251).GetString(File.ReadAllBytes(file.FullName));
                if(text.Contains("Завантажити гру") && text.Contains("Зберегти гру"))return "uk";
                if(text.Contains("Загрузить игру") && text.Contains("Сохранить игру"))return "ru";
            }
        }catch(IOException){}catch(UnauthorizedAccessException){}
        return "en";
    }
    static string language;
    static string LanguageId {get{return language??(language=Language(root));}}
    static int CodePage(string tag){
        string id=tag.Split('-')[0];
        return id=="ru" || id=="uk" ? 1251 : 1252;
    }
    static readonly Dictionary<string,Dictionary<string,string>> catalogs=new Dictionary<string,Dictionary<string,string>>();
    static Dictionary<string,string> Catalog(string config,string owner,string tag){
        string file=Path.Combine(config,"Localization",owner,tag+".json");
        Dictionary<string,string> data;
        if(catalogs.TryGetValue(file,out data))return data;
        try{
            if(File.Exists(file) && new FileInfo(file).Length<=262144)
                data=new JavaScriptSerializer{MaxJsonLength=262144,RecursionLimit=4}.Deserialize<Dictionary<string,string>>(File.ReadAllText(file));
        }catch(Exception e){Log("Localization "+owner+"/"+tag+" "+e.Message);}
        return catalogs[file]=data??new Dictionary<string,string>();
    }
    static string Lookup(string config,string owner,string key,string fallback,string legacyRu){
        foreach(string tag in new[]{LanguageId,LanguageId.Split('-')[0],"en"}){
            string label;
            if(Catalog(config,owner,tag).TryGetValue(key,out label) && !String.IsNullOrWhiteSpace(label) && label.Length<=64)return label;
            if(tag=="ru" && !String.IsNullOrWhiteSpace(legacyRu))return legacyRu;
        }
        return fallback;
    }
    public static string Translate(string owner,string key,string fallback){
        if(!Regex.IsMatch(owner??"", @"\A[a-z][a-z0-9-]{0,30}\z"))return fallback;
        return Lookup(Path.Combine(root,"Configs"),owner,key,fallback,null);
    }
    static void LocalizeMenu(Node tree,string config,bool legacy){
        if(tree.translations==null)return;
        tree.locale=LanguageId;
        if(tree.encodings==null)tree.encodings=new Dictionary<string,int>();
        tree.encodings[LanguageId]=CodePage(LanguageId);
        if(!legacy)return;
        foreach(string tag in new[]{LanguageId.Split('-')[0],LanguageId}){
            var extra=Catalog(config,"overhaul",tag);
            if(extra.Count==0)continue;
            Dictionary<string,string> labels;
            if(!tree.translations.TryGetValue(tag,out labels))tree.translations[tag]=labels=new Dictionary<string,string>();
            foreach(var pair in extra)if(!String.IsNullOrWhiteSpace(pair.Value) && pair.Value.Length<=512)labels[pair.Key]=pair.Value;
        }
    }
    sealed class MenuPage {
        public string label {get;set;}
        public Node content {get;set;}
        public Dictionary<string,Dictionary<string,string>> translations {get;set;}
    }
    static Node ReadMenu(string file,string config){
        var tree=Node.Parse(File.ReadAllText(file));
        bool legacy=Path.GetFileName(file).Equals("Mods.json",StringComparison.OrdinalIgnoreCase);
        LocalizeMenu(tree,config,legacy);
        string folder=Path.Combine(config,@"ZanUI\Pages");
        if(legacy || !Directory.Exists(folder))return tree;
        var files=Directory.GetFiles(folder,"*.json");
        Array.Sort(files,StringComparer.Ordinal);
        int index=0;
        foreach(string path in files){
            try{
                if(new FileInfo(path).Length>65536)throw new InvalidDataException("Page too large");
                var json=new JavaScriptSerializer{MaxJsonLength=524288,RecursionLimit=64};
                var page=json.Deserialize<MenuPage>(File.ReadAllText(path));
                if(page==null || String.IsNullOrWhiteSpace(page.label) || page.content==null)
                    throw new InvalidDataException("Missing page label or content");
                // Validate a copy so a broken contribution cannot disable other settings.
                var candidate=Node.Parse(json.Serialize(tree));
                var tabs=Array.Find(candidate.children,n=>n.type=="tabs" && n.id=="pages");
                var labels=new List<string>(tabs.options);
                var children=new List<Node>(tabs.children);
                labels.Insert(index,page.label);
                children.Insert(index,page.content);
                tabs.options=labels.ToArray();
                tabs.children=children.ToArray();
                if(page.translations!=null)foreach(var lang in page.translations){
                    Dictionary<string,string> table;
                    if(!candidate.translations.TryGetValue(lang.Key,out table))
                        candidate.translations[lang.Key]=table=new Dictionary<string,string>();
                    foreach(var pair in lang.Value)table.Add(pair.Key,pair.Value);
                }
                tree=Node.Parse(json.Serialize(candidate));
                index++;
            }catch(Exception e){Log("Mods page "+Path.GetFileName(path)+" "+e.Message);}
        }
        return tree;
    }
    static Node captionsLayout;
    static string Caption(string key,string fallback){
        if(captionsLayout==null){
            captionsLayout=new Node();
            try{if(File.Exists(mods)){captionsLayout=ReadMenu(mods,Path.Combine(root,"Configs"));}}
            catch(Exception e){Log("Mods captions: "+e.Message);}
        }
        var translated=captionsLayout.Translate(key,LanguageId);
        return Translate("captions",key.TrimStart('@'),translated==key?fallback:translated);
    }
    // Declarative ModsOpening subscriptions. Only this renderer owns the shared layout.
    sealed class Setting {
        public string id {get;set;}
        public string en {get;set;}
        public string ru {get;set;}
        public bool enabled {get;set;}
    }
    static Dictionary<Node,string> ModsOpening(Node tree,string config){
        var keys=new Dictionary<Node,string>();
        string folder=Path.Combine(config,@"ZanUI\Settings");
        var tabs=Array.Find(tree.children,n=>n.type=="tabs" && n.id=="pages");
        if(tabs==null || !Directory.Exists(folder))return keys;
        var ids=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        Action<Node> scan=null;
        var slots=new Dictionary<string,Node>();
        scan=n=>{
            if(n.id!=null){
                ids.Add(n.id);
                if(n.type=="text" && n.id.StartsWith("slot.mod.",StringComparison.Ordinal) && n.children.Length==0)
                    slots[n.id.Substring(5)]=n;
            }
            foreach(var child in n.children)scan(child);
        };
        scan(tree);
        var rows=new List<Node>();
        string[] files;
        try{files=Directory.GetFiles(folder,"*.json");}
        catch(Exception e){Log("ModsOpening "+e.Message);return keys;}
        Array.Sort(files,StringComparer.Ordinal);
        foreach(string file in files){
            try{
                string owner=Path.GetFileNameWithoutExtension(file);
                if(!Regex.IsMatch(owner,@"\A[a-z][a-z0-9-]{0,30}\z") || new FileInfo(file).Length>16384)
                    throw new InvalidDataException("Invalid owner or oversized settings");
                var settings=new JavaScriptSerializer{MaxJsonLength=16384,RecursionLimit=6}.Deserialize<Setting[]>(File.ReadAllText(file));
                if(settings==null || settings.Length<1 || settings.Length>16 || keys.Count+settings.Length>128)
                    throw new InvalidDataException("Invalid setting count");
                var pending=new List<Node>();
                var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach(var s in settings){
                    if(s==null || !Regex.IsMatch(s.id??"", @"\A[a-z][a-z0-9-]{0,30}\z") ||
                        (s.en??"").Length>64 || (s.ru??"").Length>64)
                        throw new InvalidDataException("Invalid setting");
                    string key="mod."+owner+"."+s.id;
                    if(ids.Contains(key) || !names.Add(key))throw new InvalidDataException("Duplicate "+key);
                    string label=Lookup(config,owner,s.id,s.en,s.ru);
                    if(String.IsNullOrWhiteSpace(label))throw new InvalidDataException("Missing label "+key);
                    pending.Add(new Node{type="toggle",id=key,height=32,text=label,value=s.enabled?1:0,onChange="preference:"+key});
                }
                // Place only validated preferences. Older layouts keep the Other tab.
                foreach(var row in pending){
                    ids.Add(row.id);
                    Node slot;
                    if(slots.TryGetValue(row.id,out slot)){
                        slot.type=row.type;slot.id=row.id;slot.text=row.text;
                        slot.value=row.value;slot.onChange=row.onChange;
                        keys.Add(slot,row.id);
                    }else{
                        rows.Add(row);keys.Add(row,row.id);
                    }
                }
                Log("ModsOpening "+owner+" "+pending.Count);
            }catch(Exception e){Log("ModsOpening "+Path.GetFileName(file)+" "+e.Message);}
        }
        if(rows.Count>0){
            int height=rows.Count*40;
            var column=new Node{type="column",gap=8,height=height,children=rows.ToArray()};
            var page=new Node{type="scrollRect",rowHeight=40,contentHeight=height,children=new[]{column}};
            tabs.options=new List<string>(tabs.options){Lookup(config,"kit","other","Other",null)}.ToArray();
            tabs.children=new List<Node>(tabs.children){page}.ToArray();
        }
        return keys;
    }
    public static event Action<string,bool> PreferenceChanged;
    static void NotifyPreference(string key,bool value){
        var listeners=PreferenceChanged;
        if(listeners==null)return;
        foreach(Action<string,bool> listener in listeners.GetInvocationList()){
            try{listener(key,value);}catch(Exception e){Log("PreferenceChanged "+key+" "+e.Message);}
        }
    }
    static Renderer OpenMods(string file,string config){
        var tree=ReadMenu(file,config);
        var registered=ModsOpening(tree,config);
        var page=new Renderer(skin,tree);
        var used=new System.Collections.Generic.HashSet<string>();
        Action<Node> bind=null;
        bind=toggle=>{
            foreach(var child in toggle.children)bind(child);
            if(toggle.type!="toggle" || toggle.onChange==null || !toggle.onChange.StartsWith("preference:"))return;
            string key=toggle.onChange.Substring(11);
            string owned;
            bool custom=registered.TryGetValue(toggle,out owned) && owned==key;
            if((!custom && key!="SkipIntro" && key!="AutoLoadSlot1" && key!="InvertAmyY") || !used.Add(key))
                throw new InvalidDataException("Unknown or duplicate preference");
            string path=Path.Combine(config,key+".cfg");
            try{
                if(File.Exists(path))using(var f=File.OpenRead(path)){
                    int c=f.ReadByte();
                    if(c==48||c==49)toggle.value=c-48;
                }
            }catch(IOException){Log("Cannot read "+key);}catch(UnauthorizedAccessException){Log("Cannot read "+key);}
            page.Changed+=(id,value)=>{
                if(id!=toggle.onChange)return;
                value=toggle.value;
                try{
                    if(File.Exists(path) && (File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)
                        throw new IOException("Linked preference");
                    using(var f=new FileStream(path,FileMode.OpenOrCreate,FileAccess.Write,FileShare.Read)){
                        f.WriteByte((byte)(48+value));f.SetLength(1);
                    }
                    Log("Saved "+key+"="+value);
                    NotifyPreference(key,value!=0);
                }catch(Exception e){
                    toggle.value=1-value;Log(e.Message);
                }
            };
        };
        bind(tree);
        page.Changed+=(id,value)=>{if(id=="overview")openOverview=true;};
        return page;
    }
    static void Overview(){
        ui=new Renderer(skin,Node.Parse(File.ReadAllText(layout)));
        Selection.Attach(ui,layout);Log("Opened Overview");
    }
    // Numbered UI Kit layouts. Buttons return their numeric action to the caller.
    static Renderer modal;
    static int modalId,modalKeys,modalIndex;
    static readonly List<Rectangle> modalRects=new List<Rectangle>();
    static readonly List<int> modalActions=new List<int>();
    static Point lastPointer;
    static int pressedButton=-1;
    static bool modalFocused;
    static Skin.Sheet pointerSheet;
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window,out Rectangle rect);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr window,ref Point point);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
    static Point ClientPointer(int width,int height){
        var hwnd=GetForegroundWindow();
        Rectangle client;
        Point p;
        if(hwnd==IntPtr.Zero || !GetClientRect(hwnd,out client) || client.Width<=0 || client.Height<=0 ||
           !GetCursorPos(out p) || !ScreenToClient(hwnd,ref p) || !client.Contains(p))return new Point(-1,-1);
        return new Point((int)((long)p.X*width/client.Width),(int)((long)p.Y*height/client.Height));
    }
    static Func<int,int,Point> readPointer=ClientPointer;
    static int EndModal(int result){
        if(modal!=null)modal.ClearLabels();
        modal=null;modalId=0;modalIndex=0;pressedButton=-1;
        modalRects.Clear();modalActions.Clear();
        return result;
    }
    public static int Modal(IntPtr dc,int width,int height,int id,bool focused){
        if(width<640 || height<480)return EndModal(0);
        int keys=0;
        int[] codes={38,40,13,27};
        for(int i=0;i<codes.Length;i++)if(keyState(codes[i])<0)keys|=1<<i;
        if(keyState(37)<0)keys|=1;
        if(keyState(39)<0)keys|=2;
        if(keyState(1)<0)keys|=16;
        int down=focused && modalFocused?keys&~modalKeys:0;
        modalFocused=focused;
        modalKeys=keys;
        if(modalId!=id){
            EndModal(0);
            var file=Path.Combine(root,@"Configs\ZanUI\Modal"+id+".json");
            if(!File.Exists(file))return 0;
            if(skin==null)skin=new Skin(root);
            var tree=Node.Parse(File.ReadAllText(file));
            tree.locale=LanguageId;
            modal=new Renderer(skin,tree);
            modal.Painted=(node,rect)=>{
                int result;
                if(node.type=="button" && !node.disabled && int.TryParse(node.action,out result)){
                    modalRects.Add(rect);modalActions.Add(result);
                }
            };
            try{pointerSheet=skin.Get("CUR000");}
            catch(IOException){pointerSheet=null;}
            catch(InvalidDataException){pointerSheet=null;}
            modalId=id;
            down=0;
        }
        float scale=Math.Min(width/640f,height/480f);
        float left=(width-640*scale)/2,top=(height-480*scale)/2;
        var pointer=focused?readPointer(width,height):new Point(-1,-1);
        bool visiblePointer=pointer.X>=0 && pointer.Y>=0 && pointerSheet!=null;
        var logical=visiblePointer?new Point((int)Math.Floor((pointer.X-left)/scale),(int)Math.Floor((pointer.Y-top)/scale)):new Point(-1,-1);
        int count=modalRects.Count;
        if((down&8)!=0)return EndModal(0);
        bool moved=lastPointer!=pointer;
        lastPointer=pointer;
        int hover=visiblePointer?modalRects.FindIndex(rect=>rect.Contains(logical)):-1;
        if(!focused || !visiblePointer || (down&15)!=0)pressedButton=-1;
        if(count>0){
            if((down&3)!=0)modalIndex=(modalIndex+((down&1)!=0?count-1:1))%count;
            else if(hover>=0 && (moved || (down&16)!=0))modalIndex=hover;
            if((down&4)!=0)return EndModal(modalActions[modalIndex]);
            if((down&16)!=0)pressedButton=hover;
            if((keys&16)==0 && pressedButton>=0){
                int pressed=pressedButton;
                pressedButton=-1;
                if(pressed==hover)return EndModal(modalActions[hover]);
            }
        }
        using(var g=Graphics.FromHdc(dc)){
            g.TranslateTransform(left,top);
            g.ScaleTransform(scale,scale);
            // Extend the dimmer symmetrically without shifting the logical dialog or mouse.
            int extraX=(int)Math.Ceiling(Math.Max(0,left)/scale);
            int extraY=(int)Math.Ceiling(Math.Max(0,top)/scale);
            var bounds=new Rectangle(-extraX,-extraY,640+2*extraX,480+2*extraY);
            var highlight=logical;
            if(count>0){
                var r=modalRects[modalIndex];
                highlight=new Point(r.X+r.Width/2,r.Y+r.Height/2);
            }
            modalRects.Clear();modalActions.Clear();
            modal.Render(g,bounds,highlight);
            if(modalRects.Count==0)return EndModal(0);
            if(visiblePointer){
                g.ResetTransform();
                var frame=pointerSheet.Frames[0];
                g.InterpolationMode=InterpolationMode.NearestNeighbor;
                g.PixelOffsetMode=PixelOffsetMode.Half;
                int k=Math.Max(1,(int)Math.Round(scale/2));
                g.DrawImage(pointerSheet.Image,new Rectangle(pointer.X,pointer.Y,k*frame.Width,k*frame.Height),
                    pointerSheet.Pixels(frame),GraphicsUnit.Pixel);
            }
        }
        return id;
    }
    static Skin skin;
    static Renderer ui;
    static Bitmap buffer;
    static Layer layer,background;
    static void DropBackground(){
        if(background!=null){background.Dispose();background=null;}
    }
    static bool dirty=true;
    static readonly int[] navigation={87,65,83,68,13,32,37,38,39,40};
    static bool held,esc,visible,consume;
    static Point mouse;
    public static void Log(string msg){
        try{File.AppendAllText(Path.Combine(root,@"System\ZanUI.log"),DateTime.Now+" "+msg+Environment.NewLine);}catch(IOException){}
    }
    static bool rightHeld;
    static int lastKeys;
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    static Func<int,short> keyState=GetAsyncKeyState;
    // The settings bridge polls buttons but supplies no wheel delta. Listen only
    // on the game's own UI thread while a mod window is open.
    sealed class MenuWheel : NativeWindow {
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern IntPtr GetActiveWindow();
        const int MouseWheel=0x020a, KillFocus=0x0008, Delta=120;
        int remainder;
        public void Open(){
            var window=GetActiveWindow();
            if(window==IntPtr.Zero || Handle!=IntPtr.Zero)return;
            try{AssignHandle(window);}
            catch(Exception e){Log("Menu wheel: "+e.Message);}
        }
        public void Close(){
            remainder=0;
            if(Handle!=IntPtr.Zero)ReleaseHandle();
        }
        protected override void WndProc(ref Message message){
            if(message.Msg==KillFocus)remainder=0;
            if(message.Msg==MouseWheel && ui!=null && visible){
                remainder+=unchecked((short)(message.WParam.ToInt64()>>16));
                message.Result=IntPtr.Zero;
                return;
            }
            base.WndProc(ref message);
        }
        public int Read(){
            int steps=remainder/Delta;
            remainder%=Delta;
            return steps;
        }
    }
    static readonly MenuWheel menuWheel=new MenuWheel();
    static void Navigate(){
        int now=0;
        foreach(int key in navigation){
            int bit=1<<(key%31);
            if(keyState(key)<0){now|=bit;if((lastKeys&bit)==0){ui.Key(key);dirty=true;}}
        }
        lastKeys=now;
    }
    public static bool Input(int x,int y,bool left,bool escape,int wheel){
        if(ui!=null && !consume)wheel+=menuWheel.Read();
        var next=new Point(x+320,y+240);
        if(ui!=null && ((mouse!=next && (left || ui.HoverChanged(mouse,next))) || held!=left || escape || wheel!=0))dirty=true;
        mouse=next;
        bool down=left&&!held,back=escape&&!esc;
        held=left;esc=escape;
        if(!visible)return false;
        if(consume){consume=left||escape;return true;}
        if(ui==null){
            if(!down || !modTab.Contains(mouse))return false;
            try{ui=OpenMods(mods,Path.Combine(root,"Configs"));Log("Opened Mods");}
            catch(Exception e){Log("Mods layout: "+e.Message);return true;}
            menuWheel.Open();
            dirty=true;consume=true;
        } else {
            bool right=keyState(2)<0;
            if(right&&!rightHeld){ui.RightClick(mouse);dirty=true;}
            rightHeld=right;Navigate();
            ui.Input(mouse,down,left,wheel,back);
            if(openOverview){openOverview=false;ui.ClearLabels();DropBackground();Overview();dirty=true;consume=true;}
            else if(ui.Closed){menuWheel.Close();dirty=true;ui.ClearLabels();DropBackground();ui=null;consume=true;}
        }
        return true;
    }
    // Sample the settings callback, including time between draws (game and wrapper).
    static long begin,last,cpu;
    static int frames,samples;
    public static void Paint(IntPtr dc,int width,int height,bool scaled){
        if(ui==null){begin=last=cpu=0;frames=samples=0;DrawFrame(dc,width,height,scaled);return;}
        var now=System.Diagnostics.Stopwatch.GetTimestamp();
        long hz=System.Diagnostics.Stopwatch.Frequency;
        if(begin==0 || now-last>hz){begin=now;frames=0;cpu=0;}
        last=now;
        DrawFrame(dc,width,height,scaled);
        cpu+=System.Diagnostics.Stopwatch.GetTimestamp()-now;
        if(++frames>1 && now-begin>=3*hz && samples<5){
            Log(String.Format(System.Globalization.CultureInfo.InvariantCulture,
                "UI kit {0}x{1} {2:F1} fps, Paint {3:F2} ms ({4} frames)",
                width,height,(frames-1)*(double)hz/(now-begin),cpu*1000.0/hz/frames,frames));
            samples++;begin=0;
        }
    }
    static Renderer captions;
    static Layer tile;
    static int Edge(int pos,int center,int height){
        return ((pos-center+480)*height+240)/480-height+center;
    }
    // Bridge passes the original game bytes through CP1251, including Han pairs.
    static char[] hanCharacters;
    static Dictionary<char,int> hanSlots;
    internal static int HanSlot(char ch){
        if(LanguageId!="zh-hans")return -1;
        if(hanSlots==null){
            LoadHan();
            hanSlots=new Dictionary<char,int>();
            for(int i=0;i<hanCharacters.Length;i++)
                if(hanCharacters[i]!=0)hanSlots[hanCharacters[i]]=i;
        }
        int slot;
        return hanSlots.TryGetValue(ch,out slot)?slot:-1;
    }
    static void LoadHan(){
        if(hanCharacters==null){
            var map=new char[20*96];
            foreach(var pair in Catalog(Path.Combine(root,"Configs"),"zh-hans","codes")){
                int code;
                if(pair.Key.Length!=1 || !Int32.TryParse(pair.Value,System.Globalization.NumberStyles.HexNumber,System.Globalization.CultureInfo.InvariantCulture,out code))continue;
                int page=(code>>8)-128, cell=(code&255)-160;
                if(page>=0 && page<20 && cell>=0)map[page*96+cell]=pair.Key[0];
            }
            hanCharacters=map;
        }
    }
    static string DecodeButton(string text){
        if(String.IsNullOrEmpty(text) || text[0]=='@' || LanguageId!="zh-hans")return text;
        LoadHan();
        var bytes=System.Text.Encoding.GetEncoding(1251).GetBytes(text);
        var label=new System.Text.StringBuilder(text.Length);
        for(int i=0;i<bytes.Length;i++){
            int page=bytes[i]-128;
            if(page>=0 && page<20 && i+1<bytes.Length && bytes[i+1]>=160){
                char glyph=hanCharacters[page*96+bytes[i+1]-160];
                if(glyph!=0){label.Append(glyph);i++;continue;}
            }
            label.Append(text[i]);
        }
        return label.ToString();
    }
    public static bool Button(IntPtr dc,int width,int height,bool scaled,int x,int y,int w,int h,string text,bool hot){
        text=DecodeButton(text);
        int fill=0;
        if(text!=null && text.StartsWith("@",StringComparison.Ordinal)){
            // Transient UI Kit buttons may append "|" and a 1-based fill byte.
            // Decode before localization. Regular captions are unchanged.
            if(text.Length>3 && text[text.Length-2]=='|' && text[text.Length-1]>=1 && text[text.Length-1]<=101){
                fill=text[text.Length-1]-1;
                text=text.Substring(0,text.Length-2);
            }
            text=Caption(text,text);
            // BTN000 includes transparent margins. Keep the visible face
            // centered even when the caller supplied just the hit rectangle.
            if(h>=16 && h<40){y-=(40-h)/2;h=40;}
        }
        if(w<40 || w>480 || h<16 || h>64 || width<640 || height<480 || height>4320 || width>8192)return false;
        int k=scaled?height:480;
        var dest=Rectangle.FromLTRB(Edge(x,width/2,k),Edge(y,height/2,k),Edge(x+w,width/2,k),Edge(y+h,height/2,k));
        if(dest.Left<0 || dest.Top<0 || dest.Right>width || dest.Bottom>height)return false;
        if(captions==null){
            if(skin==null)skin=new Skin(root);
            captions=new Renderer(skin,new Node{codePage=1251});
            AppDomain.CurrentDomain.DomainUnload+=(s,e)=>{if(tile!=null)tile.Dispose();};
            Log("UI Kit native buttons "+width+"x"+height);
        }
        if(tile==null || tile.Image==null || tile.Image.Width<dest.Width || tile.Image.Height<dest.Height){
            if(tile!=null)tile.Dispose();
            tile=new Layer(dest.Width+1,dest.Height+1);
        }
        if(tile.Image==null)return false;
        using(var g=Graphics.FromImage(tile.Image)){
            g.Clear(Color.Transparent);
            g.ScaleTransform((float)dest.Width/w,(float)dest.Height/h);
            g.InterpolationMode=InterpolationMode.NearestNeighbor;
            g.PixelOffsetMode=PixelOffsetMode.Half;
            captions.Tab(g,new Rectangle(2,0,w-4,h),hot?new Point(3,1):Point.Empty,text);
            if(fill>0)captions.ButtonProgress(g,new Rectangle(9,h/2+8,w-18,2),fill);
        }
        return tile.Present(dc,dest,new Rectangle(Point.Empty,dest.Size),width,height,false);
    }
    static void DrawFrame(IntPtr dc,int width,int height,bool scaled){
        if(modIdle==null){
            if(ui==null && !File.Exists(mods)){visible=false;return;}
            if(skin==null)skin=new Skin(root);
            modActive=TabImage("ModsActive.png");
            modIdle=TabImage("ModsIdle.png");
            Log("Settings surface "+width+"x"+height+" locale="+LanguageId);
        }
        int h=scaled?height:480,w=h*4/3;
        if(layer==null || buffer.Width!=w || buffer.Height!=h){
            DropBackground();
            if(layer==null)AppDomain.CurrentDomain.DomainUnload+=(s,e)=>{DropBackground();layer.Dispose();};
            else {if(layer.Image==null)buffer.Dispose();layer.Dispose();}
            layer=new Layer(w,h);
            buffer=layer.Image??new Bitmap(w,h,System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
            dirty=true;
        }
        if(ui==null && modHover!=modTab.Contains(mouse)){modHover=!modHover;dirty=true;}
        var target=new Rectangle((width-w)/2,(height-h)/2,w,h);

        var area=new Rectangle(0,0,640,480);
        if(dirty && ui!=null && ui.StaticBackground && layer.Image!=null && w*h<=6000000){
            if(background==null){
                background=new Layer(w,h);
                if(background.Image!=null)using(var bg=Graphics.FromImage(background.Image)){
                    bg.Clear(Color.Transparent);
                    bg.ScaleTransform(w/640f,h/480f);
                    DrawModTab(bg,true);
                    ui.Background(bg,area);
                }
            }
            if(background.Image!=null)layer.Restore(background);
        }
        bool ready=background!=null && background.Image!=null;
        if(dirty)using(var g=Graphics.FromImage(buffer)){
            dirty=false;
            if(!ready)g.Clear(Color.Transparent);
            g.ScaleTransform(w/640f,h/480f);
            g.InterpolationMode=InterpolationMode.Bilinear;
            g.PixelOffsetMode=PixelOffsetMode.Half;
            if(!ready)DrawModTab(g,ui!=null || modHover);
            if(ui!=null)ui.Render(g,area,mouse,ready);
        }
        var dest=ui==null?Rectangle.FromLTRB(target.Left+modTab.Left*w/640,target.Top+modTab.Top*h/480,
            target.Left+(modTab.Right*w+639)/640,target.Top+(modTab.Bottom*h+479)/480):target;
        var src=dest;src.Offset(-target.Left,-target.Top);
        if(layer.Image!=null && layer.Present(dc,dest,src,width,height,ui!=null)){
            visible=true;return;
        }
        using(var screen=Graphics.FromHdc(dc)){
            screen.InterpolationMode=InterpolationMode.NearestNeighbor;
            screen.PixelOffsetMode=PixelOffsetMode.Half;
            if(ui==null){
                screen.DrawImage(buffer,dest,src,GraphicsUnit.Pixel);
            } else {
                using(var brush=new SolidBrush(Color.FromArgb(180,0,0,0))){
                    screen.FillRectangle(brush,0,0,target.Left,height);
                    screen.FillRectangle(brush,target.Right,0,width-target.Right,height);
                }
                screen.DrawImage(buffer,target);
            }
        }
        visible=true;
    }
}
}
