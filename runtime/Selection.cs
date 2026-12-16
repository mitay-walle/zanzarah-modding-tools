using System;
using System.IO;
using System.Text;
using System.Security.Cryptography;
namespace ZanUI {
public static class Selection {
    public static void Attach(Renderer ui,string layout) {
        string key;
        using(var sha=SHA256.Create())
            key=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(Path.GetFullPath(layout).ToUpperInvariant()))).Substring(0,23);
        string dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"ZanZarah","ModdingTools",key);
        try{
            if(Directory.Exists(dir))foreach(var f in Directory.GetFiles(dir,"*.row")){
                int row;
                if(int.TryParse(File.ReadAllText(f),out row))ui.Restore(Path.GetFileNameWithoutExtension(f),row);
            }
        }catch(IOException){}catch(UnauthorizedAccessException){}
        ui.Selected=(id,row)=>{
            try{Directory.CreateDirectory(dir);File.WriteAllText(Path.Combine(dir,id+".row"),row.ToString());}
            catch(IOException){}catch(UnauthorizedAccessException){}
        };
    }
}
}
