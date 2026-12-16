using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace ZanUI {
// Retain the native resolution and alpha channel between frames.
// The last row is outside the logical canvas and supplies the black side overlay.
internal sealed class Layer : IDisposable {
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc,int[] info,uint usage,out IntPtr bits,IntPtr section,uint offset);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc,IntPtr bitmap);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr bitmap);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool GdiFlush();
    [DllImport("gdi32.dll")] static extern bool GdiAlphaBlend(IntPtr dst,int x,int y,int w,int h,IntPtr src,int sx,int sy,int sw,int sh,uint blend);
    IntPtr source,dib,old,pixels;
    public Bitmap Image;
    [DllImport("kernel32.dll",EntryPoint="RtlMoveMemory")]
    static extern void Copy(IntPtr dest,IntPtr src,UIntPtr bytes);
    public void Restore(Layer background){
        Copy(pixels,background.pixels,(UIntPtr)(Image.Width*Image.Height*4));
    }
    public Layer(int width,int height){
        height++;
        source=CreateCompatibleDC(IntPtr.Zero);

        dib=CreateDIBSection(source,new int[]{40,width,-height,0x200001,0,0,0,0,0,0},0,out pixels,IntPtr.Zero,0);
        if(dib==IntPtr.Zero||source==IntPtr.Zero){Dispose();return;}
        old=SelectObject(source,dib);
        if(old==IntPtr.Zero){Dispose();return;}
        Image=new Bitmap(width,height-1,width*4,PixelFormat.Format32bppPArgb,pixels);
        Marshal.WriteInt32(pixels,width*(height-1)*4,unchecked((int)0xb4000000));
    }
    public bool Present(IntPtr dc,Rectangle dest,Rectangle src,int width,int height,bool sides){
        const uint blend=0x01ff0000;
        if(!GdiAlphaBlend(dc,dest.X,dest.Y,dest.Width,dest.Height,source,src.X,src.Y,src.Width,src.Height,blend))return false;
        if(sides){
            if(dest.Left>0)GdiAlphaBlend(dc,0,0,dest.Left,height,source,0,Image.Height,1,1,blend);
            if(dest.Right<width)GdiAlphaBlend(dc,dest.Right,0,width-dest.Right,height,source,0,Image.Height,1,1,blend);
        }
        GdiFlush();
        return true;
    }
    public void Dispose(){

        if(Image!=null){Image.Dispose();Image=null;}
        if(old!=IntPtr.Zero)SelectObject(source,old);
        if(dib!=IntPtr.Zero)DeleteObject(dib);
        if(source!=IntPtr.Zero)DeleteDC(source);
        old=dib=source=IntPtr.Zero;
    }
}
}
