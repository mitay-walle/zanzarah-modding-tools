using System;
using System.IO;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Text.RegularExpressions;

namespace ZanUI {
public sealed class Node {
    public string shape,locale,onChange;
    public Dictionary<string,Dictionary<string,string>> translations;
    public Dictionary<string,int> encodings;
    public string Translate(string key,string language){
        if(key==null || !key.StartsWith("@") || translations==null)return key;
        foreach(string lang in new[]{language,language.Split('-')[0],"en"}){
            Dictionary<string,string> table;string s;
            if(translations.TryGetValue(lang,out table) && table!=null && table.TryGetValue(key.Substring(1),out s) && !String.IsNullOrEmpty(s))return s;
        }
        return key;
    }
    public void Localize(string language){
        int cp;
        if(String.IsNullOrEmpty(language))language="en";
        if(encodings!=null && encodings.TryGetValue(language,out cp) && (cp==1251||cp==1252))codePage=cp;
        Resolve(this,language);
    }
    void Resolve(Node n,string lang){
        n.text=Translate(n.text,lang);
        n.tooltip=Translate(n.tooltip,lang);
        for(int i=0;i<n.options.Length;i++)n.options[i]=Translate(n.options[i],lang);
        if(n.menu!=null)for(int i=0;i<n.menu.Length;i++)n.menu[i]=Translate(n.menu[i],lang);
        foreach(var c in n.children)Resolve(c,lang);
    }
    public string type,id,text,font,sheet,action,group,bind,align,tooltip;
    public int width,height,pad,gap,index,count,value,min,max,step,contentHeight,pageSize,rowHeight,opacity,codePage;
    public bool disabled,vertical,resizable,collapsed,hidden;
    public int x,y,selected=-1;
    public Node[] children;
    public string[] options,menu,actions;
    public Node() {
        max=100;step=1;gap=4;opacity=180;codePage=1252;rowHeight=36;
        children=new Node[0];options=new string[0];
    }
    public static Node Parse(string json) {
        if(json.Length>524288) throw new InvalidDataException("Layout exceeds 512 KiB");
        var root=new JavaScriptSerializer {RecursionLimit=64}.Deserialize<Node>(json);
        if(root==null || root.type!="window" || root.width<160 || root.height<96 ||
           root.width>1280 || root.height>960 || (root.codePage!=1251 && root.codePage!=1252))
            throw new InvalidDataException("Expected window, width 160..1280, height 96..960, codePage 1251 or 1252");
        var ids=new HashSet<string>();
        int nodes=0;
        Validate(root,ids,ref nodes);
        return root;
    }
    static void Validate(Node n,HashSet<string> ids,ref int nodes) {
        if(n==null || n.children==null || n.options==null || ++nodes>2000 ||
            !Regex.IsMatch(n.type??"",@"\A(window|mask|floating|collapseTitle|resizeToggle|row|column|title|text|richText|icon|item|button|close|toggle|toggleGroup|slider|progress|separator|scrollRect|scrollbar|list|pagination|tabs|dropdown|spacer|panel|overlay)\z"))
            throw new InvalidDataException("Unknown widget or too many widgets");
        if(n.width<0 || n.height<0 || n.width>4096 || n.height>100000 || n.gap<0 || n.gap>512 ||
           n.pad<0 || n.pad>512 || n.index<0 || n.max<=n.min || n.min< -1000000 || n.max>1000000 ||
           n.step<1 || n.step>1000000 || n.rowHeight<1 || n.rowHeight>2048 || n.contentHeight<0 ||
           n.contentHeight>100000 || n.pageSize<0 || n.pageSize>2000 || n.opacity<0 || n.opacity>255 ||
           n.options.Length>256 || Array.Exists(n.options,x=>x==null) || (n.text??"").Length>16384)
            throw new InvalidDataException("Invalid widget parameters "+n.id);
        if(n.menu!=null && (n.menu.Length>256 || n.actions==null || n.menu.Length!=n.actions.Length))throw new InvalidDataException("Match menu labels to actions");
        if(n.type=="floating" && (n.width<168 || n.height<80 || Math.Abs((long)n.x)>4096 || Math.Abs((long)n.y)>4096))
            throw new InvalidDataException("Floating window needs width >=168 and height >=80");
        if(n.id!=null && (!Regex.IsMatch(n.id,@"\A[\w.-]{1,80}\z") || !ids.Add(n.id)))
            throw new InvalidDataException("Invalid or duplicate ID "+n.id);
        if((n.type=="tabs" || n.type=="dropdown" || n.type=="toggleGroup") &&
            (n.options.Length==0 || (n.type=="tabs" && n.children.Length!=n.options.Length)))
            throw new InvalidDataException("Check options for "+n.id);
        if(n.type=="scrollRect" && n.children.Length!=1)
            throw new InvalidDataException("ScrollRect needs one child");
        foreach(var child in n.children) Validate(child,ids,ref nodes);
    }
}
}
