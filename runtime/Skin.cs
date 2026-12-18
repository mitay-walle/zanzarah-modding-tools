using System;
using System.IO;
using System.Drawing;
using System.Drawing.Imaging;
using System.Collections.Generic;
using System.Text;
using System.Text.RegularExpressions;

namespace ZanUI {
public sealed class Skin : IDisposable {
    readonly string folder;
    readonly Dictionary<string,Tuple<long,int>> entries = new Dictionary<string,Tuple<long,int>>();
    readonly Dictionary<string,Sheet> cache = new Dictionary<string,Sheet>();
    readonly long start;
    public sealed class Sheet {
        public Bitmap Image;
        public int Scale=1;
        public Rectangle Pixels(Rectangle logical) {
            int row=Frames[0].Y;
            return new Rectangle(logical.X*Scale,row+(logical.Y-row)*Scale,logical.Width*Scale,logical.Height*Scale);
        }
        public List<Rectangle> Frames = new List<Rectangle>();
    }
    public Skin(string game) {
        folder=Path.Combine(game,"Resources");
        using(var reader=new BinaryReader(File.OpenRead(Path.Combine(folder,"DATA_0.PAK")))) {
            if(reader.ReadInt32()!=0) throw new InvalidDataException("Unknown PAK version");
            int count=reader.ReadInt32();
            if(count<1 || count>100000) throw new InvalidDataException("Invalid file count");
            for(int i=0;i<count;i++) {
                int len=reader.ReadInt32();
                if(len<1 || len>1024) throw new InvalidDataException("Invalid path length");
                string path=Encoding.ASCII.GetString(reader.ReadBytes(len)).ToUpperInvariant();
                uint offset=reader.ReadUInt32();
                int size=reader.ReadInt32();
                if(path.StartsWith(@"..\RESOURCES\BITMAPS\") && size>8 && size<=16777216)
                    entries[Path.GetFileName(path)]=Tuple.Create((long)offset,size-8);
            }
            start=reader.BaseStream.Position+4;
        }
    }
    byte[] Read(string name) {
        string file=Path.Combine(folder,"Bitmaps",name);
        using(var stream=File.OpenRead(File.Exists(file)?file:Path.Combine(folder,"DATA_0.PAK"))) {
            int length;
            if(stream.Name.EndsWith(".PAK",StringComparison.OrdinalIgnoreCase)) {
                Tuple<long,int> entry;
                if(!entries.TryGetValue(name,out entry)) return null;
                length=entry.Item2; stream.Position=start+entry.Item1;
            } else length=checked((int)stream.Length);
            if(length<54 || length>16777216) throw new InvalidDataException(name);
            var bytes=new BinaryReader(stream).ReadBytes(length);
            if(bytes.Length!=length || bytes[0]!=66 || bytes[1]!=77) throw new InvalidDataException(name);
            return bytes;
        }
    }
    public sealed class Art {
        public string name,target;
        public int k,w,h,count;
        public string[] source,outputs;
    }
    Art[] art;
    static string Digest(byte[] bytes){
        using(var sha=System.Security.Cryptography.SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","").ToLowerInvariant();
    }
    void Hd(string name,ref byte[] tex,ref byte[] mask,ref int scale){
        if(art==null){
            string index=Path.Combine(folder,@"Bitmaps\ZUI2.json");
            art=File.Exists(index)&&new FileInfo(index).Length<100000 ?
                new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<Art[]>(File.ReadAllText(index)) : new Art[0];
        }
        foreach(var a in art){
            if(a.name!=name || a.k<2 || a.k>3 || !Regex.IsMatch(a.target,@"^[A-Z]{3}[0-9]{3}$"))continue;
            if(a.source.Length!=(mask==null?1:2)||Digest(tex)!=a.source[0]||(mask!=null&&Digest(mask)!=a.source[1]))continue;
            var t=Read(a.target+"T.BMP");
            var m=mask==null?null:Read(a.target+"M.BMP");
            if(t==null||Digest(t)!=a.outputs[0]||(mask!=null&&(m==null||Digest(m)!=a.outputs[1])))continue;
            tex=t;mask=m;scale=a.k;return;
        }
    }
    public unsafe Sheet Get(string name) {
        Sheet sheet;
        if(name!=null && cache.TryGetValue(name,out sheet))return sheet;
        if(name==null || !Regex.IsMatch(name,@"\A(?:[A-Z]{3}|CH[0-3])[0-9]{3}\z")) throw new InvalidDataException("Invalid sheet name");

        var tex=Read(name+"T.BMP");
        if(tex==null) throw new InvalidDataException("Missing sheet "+name);
        var mask=Read(name+"M.BMP");
        int scale=1;
        try{Hd(name,ref tex,ref mask,ref scale);}catch(IOException){}catch(ArgumentException){}catch(InvalidOperationException){}
        using(var src=new Bitmap(new MemoryStream(tex)))
        using(var alpha=mask==null?null:new Bitmap(new MemoryStream(mask))) {
            int w=src.Width,h=src.Height;
            if(w>16384 || h>2048 || (alpha!=null && alpha.Size!=src.Size)) throw new InvalidDataException(name+" dimensions");
            sheet=new Sheet { Scale=scale, Image=new Bitmap(w,h,PixelFormat.Format32bppPArgb) };
            int left=0;
            if(name!="STD000" && h<128*scale) {
                for(int x=0;x<w;x++) {
                    if((src.GetPixel(x,0).ToArgb()&0xffffff)==0) continue;
                    sheet.Frames.Add(new Rectangle(left/scale,1,(x-left+1)/scale,(h-1)/scale));
                    left=x+1;
                }
            }
            if(sheet.Frames.Count==0) sheet.Frames.Add(new Rectangle(0,0,w/scale,h/scale));
            var bounds=new Rectangle(0,0,w,h);
            var pixels=src.LockBits(bounds,ImageLockMode.ReadOnly,PixelFormat.Format32bppArgb);
            var opacity=alpha==null?null:alpha.LockBits(bounds,ImageLockMode.ReadOnly,PixelFormat.Format32bppArgb);
            var dest=sheet.Image.LockBits(bounds,ImageLockMode.WriteOnly,PixelFormat.Format32bppPArgb);
            try {
                for(int y=0;y<h;y++){
                    byte* rgb=(byte*)pixels.Scan0+y*pixels.Stride;
                    byte* m=opacity==null?null:(byte*)opacity.Scan0+y*opacity.Stride;
                    byte* d=(byte*)dest.Scan0+y*dest.Stride;
                    for(int i=0;i<4*w;i+=4){
                        int a=m==null?255:m[i+2];
                        for(int j=0;j<3;j++)d[i+j]=(byte)((rgb[i+j]*a+127)/255);
                        d[i+3]=(byte)a;
                    }
                }
            }finally{
                src.UnlockBits(pixels);
                if(alpha!=null)alpha.UnlockBits(opacity);
                sheet.Image.UnlockBits(dest);
            }
        }
        cache.Add(name,sheet);
        return sheet;
    }
    public void Dispose() { foreach(var s in cache.Values) s.Image.Dispose(); cache.Clear(); }
}
}
