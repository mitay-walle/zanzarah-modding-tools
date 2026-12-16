using System;
using System.IO;
using System.Linq;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;
using ZanUI;

class Preview:Form {
    bool remember;
    Skin skin;
    Renderer ui;
    string file;
    Point cursor;
    Bitmap frame;
    void LoadWindow(){
        var n=Node.Parse(File.ReadAllText(file));
        ui=new Renderer(skin,n);
        if(remember)Selection.Attach(ui,file);
        if(frame!=null)frame.Dispose();
        frame=new Bitmap(Math.Max(n.width+36,640),Math.Max(n.height+36,480));
        ClientSize=new Size(frame.Width*2,frame.Height*2);
        ui.Changed+=(id,v)=>Text=id+" = "+v+"    |    F5 reload";
        Text="ZanZarah UI    |    F5 reload";
        Invalidate();
    }
    void Draw(){
        using(var g=Graphics.FromImage(frame)){
            g.Clear(Color.FromArgb(43,65,68));
            ui.Render(g,new Rectangle(Point.Empty,frame.Size),cursor);
        }
    }
    protected override void OnPaint(PaintEventArgs e){
        Draw();e.Graphics.InterpolationMode=InterpolationMode.NearestNeighbor;
        e.Graphics.PixelOffsetMode=PixelOffsetMode.Half;
        e.Graphics.DrawImage(frame,ClientRectangle);
    }
    void Send(MouseEventArgs e,bool down,int wheel,bool up=false){
        cursor=new Point(e.X*frame.Width/Math.Max(1,ClientSize.Width),e.Y*frame.Height/Math.Max(1,ClientSize.Height));
        ui.Input(cursor,down,!up && e.Button==MouseButtons.Left,wheel,false);
        if(ui.Closed)Close();else Invalidate();
    }
    void Check(string id,int value){
        Console.WriteLine(id+" expected "+value+" actual "+ui.Find(id).value);if(ui.Find(id).value!=value)throw new Exception(id);
    }
    void PressAt(int x,int y){
        Draw();cursor=new Point(x,y);ui.Input(cursor,true,true,0,false);ui.Input(cursor,false,false,0,false);Draw();
    }
    static string Locate(){
        string local=Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,".."));
        if(File.Exists(Path.Combine(local,@"Resources\DATA_0.PAK")))return local;
        foreach(var drive in DriveInfo.GetDrives()){
            if(drive.DriveType!=DriveType.Fixed)continue;
            foreach(string prefix in new[]{@"SteamLibrary",@"Program Files (x86)\Steam",@"Steam"}){
                string root=Path.Combine(drive.Name,prefix,@"steamapps\common\ZanZarah");
                if(File.Exists(Path.Combine(root,@"Resources\DATA_0.PAK")))return root;
            }
        }
        throw new DirectoryNotFoundException("Pass the game directory as argument 1.");
    }
    [STAThread] static void Main(string[] args){
        using(var form=new Preview())
        using(var s=new Skin(args.Length>0?args[0]:Locate())){
            form.skin=s;
            form.file=args.Length>1?args[1]:Path.Combine(args.Length>0?args[0]:Locate(),@"Configs\ZanUI\Overview.json");
            form.remember=args.Length<3;
            form.DoubleBuffered=true;form.LoadWindow();form.Draw();
            if(args.Length>2){
                form.Draw();
                var click=new MouseEventArgs(MouseButtons.Left,1,422,500,0);
                form.Send(click,true,0);form.Send(click,false,0,true);form.Draw();
                form.ui.Key(40);form.Draw();if(form.ui.Find("inventory").selected!=3)throw new Exception("Mouse to arrow");
                form.ui.Key(87);form.Draw();
                if(form.ui.Find("inventory").selected!=2)throw new Exception("Selection");
                form.frame.Save("items.png");
                form.ui.Input(new Point(230,260),true,true,0,false);
                form.ui.Input(new Point(230,200),false,true,0,false);
                form.ui.Input(new Point(230,200),false,false,0,false);
                if(form.ui.Offset("inventory")!=60 || form.ui.Find("inventory").selected!=2)throw new Exception("Pan");
                form.LoadWindow();form.Draw();
                form.ui.Key(83);form.ui.Key(83);form.ui.Key(65);form.ui.Key(65);form.ui.Key(13);form.Check("pages",1);
                form.ui.Key(65);form.ui.Key(32);form.Check("pages",0);form.Draw();
                for(int i=0;i<8;i++){form.ui.Key(83);form.Draw();}
                if(form.ui.Offset("inventory")!=94 || form.ui.Find("inventory").selected!=7)throw new Exception("Reveal "+form.ui.Offset("inventory"));
                form.LoadWindow();form.Draw();
                form.LoadWindow();form.Draw();
                form.PressAt(495,410);form.Check("inventory",1);
                form.PressAt(495,410);form.PressAt(495,410);form.Check("inventory",2);
                form.PressAt(260,116);form.Check("pages",1);
                form.frame.Save("controls.png");
                form.PressAt(100,270);form.Check("power",0);
                form.ui.Key(68);form.Draw();form.Check("power",1);
                form.ui.Key(39);form.Draw();form.Check("power",2);
                form.ui.Key(37);form.Draw();form.Check("power",1);
                form.PressAt(563,270);form.Check("power",100);
                form.PressAt(380,116);form.Check("pages",2);
                form.frame.Save("layout.png");
                form.PressAt(140,116);form.Check("inventory",2);
                form.PressAt(495,116);form.Check("pages",3);
                form.frame.Save("windows.png");
                form.PressAt(144,196);if(!form.ui.Find("float").collapsed)throw new Exception("Collapse");
                form.PressAt(144,196);form.PressAt(272,156);if(form.ui.Find("float").resizable)throw new Exception("Resize");
                Console.WriteLine("Preview checks passed");return;
            }
            form.MouseDown+=(o,e)=>{form.Send(e,e.Button==MouseButtons.Left,0);if(e.Button==MouseButtons.Right)form.ui.RightClick(form.cursor);};
            form.MouseMove+=(o,e)=>form.Send(e,false,0);
            form.MouseUp+=(o,e)=>form.Send(e,false,0,true);
            form.MouseWheel+=(o,e)=>form.Send(e,false,Math.Sign(e.Delta));
            form.KeyDown+=(o,e)=>{
                if(new[]{Keys.W,Keys.A,Keys.S,Keys.D,Keys.Enter,Keys.Space,Keys.Up,Keys.Down,Keys.Left,Keys.Right}.Contains(e.KeyCode)){
                    form.ui.Key((int)e.KeyCode);if(form.ui.Closed)form.Close();else form.Invalidate();return;
                }
                if(e.KeyCode==Keys.F5)try{form.LoadWindow();form.Draw();}catch(Exception ex){MessageBox.Show(ex.Message);}
                if(e.KeyCode==Keys.Escape){form.ui.Input(form.cursor,false,false,0,true);if(form.ui.Closed)form.Close();form.Invalidate();}
            };
            Application.Run(form);
        }
    }
}






