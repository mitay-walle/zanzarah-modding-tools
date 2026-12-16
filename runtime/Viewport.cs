using System;
using System.IO;
using System.Text;
using System.Drawing;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using ZanUI;

class Viewport {
    public class Request { public string layout,lang,op; public int x,y,key,wheel; }
    static void Main(string[] args){
        Console.InputEncoding=Console.OutputEncoding=new UTF8Encoding(false);
        var json=new JavaScriptSerializer{MaxJsonLength=12000000};
        using(var skin=new Skin(args[0])){
            Renderer ui=null;
            Bitmap image=null;
            var bounds=new List<int[]>();
            string line,msg="";
            while((line=Console.ReadLine())!=null)try{
                var a=json.Deserialize<Request>(line);
                if(a.layout!=null){
                    var root=Node.Parse(a.layout);
                    root.locale=a.lang??root.locale;
                    ui=new Renderer(skin,root);
                    var ids=new Dictionary<Node,int>();
                    Action<Node> visit=null;
                    visit=n=>{ids[n]=ids.Count;foreach(var c in n.children)visit(c);};visit(root);
                    ui.Painted=(n,r)=>bounds.Add(new[]{ids[n],r.X,r.Y,r.Width,r.Height});
                    ui.Changed+=(id,v)=>msg=id+" = "+v;
                    ui.Selected=(id,v)=>msg=id+"  row "+v;
                    if(image!=null)image.Dispose();
                    image=new Bitmap(Math.Max(640,root.width),Math.Max(480,root.height),System.Drawing.Imaging.PixelFormat.Format32bppPArgb);msg="";
                }
                var p=new Point(a.x,a.y);
                if(a.op=="right")ui.RightClick(p);
                else if(a.op=="key")ui.Key(a.key);
                else if(a.op!=null)ui.Input(p,a.op=="down",a.op=="down"||a.op=="drag",a.wheel,false);
                bounds.Clear();
                using(var g=Graphics.FromImage(image)){
                    g.Clear(Color.FromArgb(29,38,51));ui.Render(g,new Rectangle(Point.Empty,image.Size),p);
                }
                using(var stream=new MemoryStream()){
                    image.Save(stream,System.Drawing.Imaging.ImageFormat.Png);
                    Console.WriteLine(json.Serialize(new {bounds,msg,closed=ui.Closed,png=Convert.ToBase64String(stream.ToArray())}));
                }
            }catch(Exception e){Console.WriteLine(json.Serialize(new {error=e.GetBaseException().Message}));}
        }
    }
}

