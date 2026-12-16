using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Linq;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using ZanUI;

class Designer:Form {
    JavaScriptSerializer json=new JavaScriptSerializer{RecursionLimit=64};
    TreeView tree=new TreeView{Dock=DockStyle.Left,Width=210,HideSelection=false};
    DataGridView grid=new DataGridView{Dock=DockStyle.Right,Width=310,RowHeadersVisible=false,AllowUserToAddRows=false,AllowUserToDeleteRows=false,AutoSizeColumnsMode=DataGridViewAutoSizeColumnsMode.Fill};
    FlowLayoutPanel bar=new FlowLayoutPanel{Dock=DockStyle.Top,Height=68,AutoSize=true};
    Label status=new Label{Dock=DockStyle.Bottom,Height=28,TextAlign=ContentAlignment.MiddleLeft};
    ComboBox kind=new ComboBox{Width=112,DropDownStyle=ComboBoxStyle.DropDownList};
    ComboBox lang=new ComboBox{Width=72};
    CheckBox test=new CheckBox{Text="Test",Appearance=Appearance.Button,AutoSize=true};
    PictureBox canvas=new PictureBox{Dock=DockStyle.Fill,BackColor=Color.FromArgb(22,28,36),SizeMode=PictureBoxSizeMode.Zoom};
    Node root,selected;
    Skin skin;
    Renderer ui;
    Bitmap frame;
    Dictionary<Node,Node> map=new Dictionary<Node,Node>();
    Dictionary<Node,TreeNode> branches=new Dictionary<Node,TreeNode>();
    List<KeyValuePair<Node,Rectangle>> boxes=new List<KeyValuePair<Node,Rectangle>>();
    Stack<string> undo=new Stack<string>();
    string last,saved;
    bool busy,drag,resize;
    Rectangle start;
    Point origin,pos;
    static Node defaults=new Node();
    object Pack(Node n){
        var d=new Dictionary<string,object>();
        foreach(var f in typeof(Node).GetFields()){
            var v=f.GetValue(n);
            if(v==null || Object.Equals(v,f.GetValue(defaults)) || (v is Array && ((Array)v).Length==0))continue;
            d[f.Name]=f.Name=="children"?n.children.Select(Pack).ToArray():v;
        }
        return d;
    }
    string Data(){return json.Serialize(Pack(root));}
    void AddButton(string label,Action action){
        var b=new Button{Text=label,AutoSize=true,AutoSizeMode=AutoSizeMode.GrowAndShrink,FlatStyle=FlatStyle.System};
        b.Click+=(o,e)=>Safe(action);bar.Controls.Add(b);
    }
    void Safe(Action a){
        try{a();}catch(Exception e){status.Text=e.GetBaseException().Message;if(last!=null)LoadData(last);}
    }
    void Pair(Node a,Node b){
        map[b]=a;
        for(int i=0;i<a.children.Length;i++)Pair(a.children[i],b.children[i]);
    }
    TreeNode Branch(Node n){
        var b=new TreeNode(n.type+"  "+(n.id??n.text)){Tag=n};branches[n]=b;
        foreach(var c in n.children)b.Nodes.Add(Branch(c));
        return b;
    }
    void ResetView(){
        var copy=Node.Parse(Data());copy.locale=lang.Text;
        map.Clear();Pair(root,copy);
        ui=new Renderer(skin,copy);
        ui.Painted=(n,r)=>boxes.Add(new KeyValuePair<Node,Rectangle>(map[n],r));
        ui.Changed+=(id,v)=>status.Text=id+" = "+v;
        ui.Selected+=(id,v)=>status.Text=id+"  row "+v;
        if(frame!=null)frame.Dispose();
        frame=new Bitmap(Math.Max(640,root.width+24),Math.Max(480,root.height+24));
        canvas.Image=frame;Draw();
    }
    void Draw(){
        boxes.Clear();
        using(var g=Graphics.FromImage(frame)){
            g.Clear(Color.FromArgb(42,56,70));
            ui.Render(g,new Rectangle(Point.Empty,frame.Size),pos);
            var r=boxes.LastOrDefault(b=>b.Key==selected).Value;
            if(!test.Checked && r.Width>0 && r.Height>0){
                g.DrawRectangle(Pens.Cyan,r.X,r.Y,r.Width-1,r.Height-1);
                g.FillRectangle(Brushes.Cyan,r.Right-7,r.Bottom-7,7,7);
            }
        }
        canvas.Invalidate();
    }
    void Inspect(){
        busy=true;grid.Rows.Clear();
        foreach(var name in "id text action onChange menu actions width height pad gap x y shape options bind value step min max count index rowHeight pageSize contentHeight font sheet align opacity vertical resizable collapsed hidden selected locale codePage".Split(' ')){
            var f=typeof(Node).GetField(name);
            var v=f.GetValue(selected);
            if((name=="locale"||name=="codePage")&&selected!=root)continue;
            grid.Rows.Add(name,v is Array?json.Serialize(v):Convert.ToString(v));
        }
        busy=false;
    }
    void RefreshTree(){
        busy=true;tree.BeginUpdate();tree.Nodes.Clear();branches.Clear();tree.Nodes.Add(Branch(root));
        tree.ExpandAll();tree.SelectedNode=branches[selected];tree.EndUpdate();busy=false;
        Inspect();
    }
    void Commit(){
        ResetView();
        var data=Data();if(last!=null && last!=data)undo.Push(last);
        last=data;RefreshTree();Text="ZanZarah   /   Window Designer"+(last==saved?"":"   *");
    }
    void LoadData(string data){
        root=Node.Parse(data);selected=root;
        busy=true;lang.Items.Clear();
        if(root.translations!=null)lang.Items.AddRange(root.translations.Keys.ToArray());
        lang.Text=root.locale??"en";busy=false;
        Commit();
    }
    void EditField(int row){
        var name=(string)grid[0,row].Value;
        var f=typeof(Node).GetField(name);string s=Convert.ToString(grid[1,row].Value);
        object v=s==""?f.GetValue(defaults):f.FieldType.IsArray?json.Deserialize<string[]>(s):Convert.ChangeType(s,f.FieldType);
        f.SetValue(selected,v);
        if(name=="locale")lang.Text=s;
        Commit();
    }
    Node ParentNode(){return branches[selected].Parent==null?null:(Node)branches[selected].Parent.Tag;}
    void MoveNode(int dir){
        var p=ParentNode();if(p==null)return;
        var a=p.children.ToList();int i=a.IndexOf(selected);
        if(dir!=0 && (i+dir<0||i+dir>=a.Count))return;
        a.RemoveAt(i);if(dir==0)selected=p;else a.Insert(i+dir,selected);
        p.children=a.ToArray();Commit();
    }
    void Insert(){
        var parent=selected;
        while(!"window floating panel column row overlay mask list".Split(' ').Contains(parent.type))
            parent=(Node)branches[parent].Parent.Tag;
        var c=new Node{type=kind.Text,height=32};
        if("text title button item toggle richText floating collapseTitle".Split(' ').Contains(c.type))c.text=c.type;
        if(c.type=="floating"){c.width=240;c.height=160;c.resizable=true;}
        if(c.type=="mask"){c.shape="ellipse";c.height=120;}
        if(c.type=="scrollbar"){c.width=18;c.height=100;}
        if(c.type=="tabs"||c.type=="toggleGroup"||c.type=="dropdown")c.options=new[]{"One","Two"};
        if(c.type=="tabs"||c.type=="scrollRect"){
            c.height=140;c.children=c.options.Length==0?new[]{new Node{type="column"}}:c.options.Select(x=>new Node{type="column"}).ToArray();
        }
        parent.children=parent.children.Concat(new[]{c}).ToArray();selected=c;Commit();
    }

    void Table(bool rows){
        if(rows && selected.type!="list"){status.Text="Select a list first.";return;}
        using(var dialog=new Form{Text=rows?"Fill list":"Translations   /   "+lang.Text,Width=630,Height=440,StartPosition=FormStartPosition.CenterParent}){
            var table=new DataGridView{Dock=DockStyle.Fill,AutoSizeColumnsMode=DataGridViewAutoSizeColumnsMode.Fill};
            var apply=new Button{Dock=DockStyle.Bottom,Text="Apply",DialogResult=DialogResult.OK,Height=36};
            dialog.Controls.Add(table);dialog.Controls.Add(apply);
            if(rows){
                foreach(var k in new[]{"Label or @key","Icon","Count","Action"})table.Columns.Add(k,k);
                foreach(var c in selected.children){
                    if(c.type!="item")throw new Exception("Fill list supports item rows only.");
                    table.Rows[table.Rows.Add(c.text,c.index,c.count,c.action)].Tag=c;
                }
            }else{
                table.Columns.Add("key","Key");table.Columns.Add("text","Translation");
                if(root.translations!=null)foreach(var k in root.translations.Values.SelectMany(t=>t.Keys).Distinct())
                    table.Rows.Add(k,root.translations.ContainsKey(lang.Text)&&root.translations[lang.Text].ContainsKey(k)?root.translations[lang.Text][k]:"");
            }
            foreach(DataGridViewColumn col in table.Columns)col.SortMode=DataGridViewColumnSortMode.NotSortable;
            if(dialog.ShowDialog(this)!=DialogResult.OK)return;
            var items=new List<Node>();var strings=new Dictionary<string,string>();
            foreach(DataGridViewRow row in table.Rows){
                if(row.IsNewRow)continue;
                Func<int,string> get=i=>Convert.ToString(row.Cells[i].Value);
                if(rows){
                    var c=row.Tag as Node??new Node{type="item"};
                    c.text=get(0);c.index=get(1)==""?0:int.Parse(get(1));c.count=get(2)==""?1:int.Parse(get(2));c.action=get(3)==""?null:get(3);items.Add(c);
                }else if(get(0)!="")strings.Add(get(0).TrimStart('@'),get(1));
            }
            if(rows){selected.children=items.ToArray();selected.selected=-1;selected.value=0;}
            else{
                if(root.translations==null)root.translations=new Dictionary<string,Dictionary<string,string>>();
                root.translations[lang.Text]=strings;
                if(!lang.Items.Contains(lang.Text))lang.Items.Add(lang.Text);
            }
            Commit();
        }
    }
    void MouseInput(MouseEventArgs e,bool down,bool up){
        double scale=Math.Min((double)canvas.Width/frame.Width,(double)canvas.Height/frame.Height);
        if(scale<=0)return;
        pos=new Point((int)((e.X-canvas.Width/2)/scale)+frame.Width/2,(int)((e.Y-canvas.Height/2)/scale)+frame.Height/2);
        if(test.Checked){
            if(down && e.Button==MouseButtons.Right)ui.RightClick(pos);
            else ui.Input(pos,down,!up && e.Button==MouseButtons.Left,Math.Sign(e.Delta),false);
            if(ui.Closed)test.Checked=false;else Draw();
            return;
        }
        if(down){
            var hit=boxes.LastOrDefault(b=>b.Value.Contains(pos));
            if(hit.Key==null)return;
            tree.SelectedNode=branches[hit.Key];start=hit.Value;origin=pos;
            resize=pos.X>=start.Right-9 && pos.Y>=start.Bottom-9;
            drag=e.Button==MouseButtons.Left && (resize||selected.type=="floating");
            if(e.Button==MouseButtons.Right){
                var menu=new ContextMenuStrip();
                menu.Items.Add("Add "+kind.Text,null,(o,a)=>Safe(Insert));
                if(selected.type=="list")menu.Items.Add("Fill list",null,(o,a)=>Safe(()=>Table(true)));
                menu.Items.Add("Remove",null,(o,a)=>Safe(()=>MoveNode(0)));menu.Show(canvas,e.Location);
            }
        }else if(drag){
            if(up){drag=false;Commit();return;}
            int dx=pos.X-origin.X,dy=pos.Y-origin.Y;
            if(resize){
                selected.width=Math.Max(selected==root?160:selected.type=="floating"?168:8,Math.Min(640,start.Width+dx));
                selected.height=Math.Max(selected==root?96:selected.type=="floating"?80:8,Math.Min(480,start.Height+dy));
            }else{selected.x+=dx;selected.y+=dy;origin=pos;}
            ResetView();
        }else if(e.Delta!=0){ui.Input(pos,false,false,Math.Sign(e.Delta),false);Draw();}
    }
    bool Discard(){return saved==last||MessageBox.Show("Discard unsaved changes?","Window Designer",MessageBoxButtons.YesNo)==DialogResult.Yes;}
    void Save(){
        using(var file=new SaveFileDialog{Filter="Window layout|*.json",FileName="Window.json",InitialDirectory=Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)}){
            if(file.ShowDialog()!=DialogResult.OK)return;
            if(File.Exists(file.FileName)&&(File.GetAttributes(file.FileName)&FileAttributes.ReparsePoint)!=0)throw new Exception("Save outside Vortex links.");
            File.WriteAllText(file.FileName,last);saved=last;Text=Text.TrimEnd('*');status.Text=file.FileName;
        }
    }
    protected override bool ProcessCmdKey(ref Message msg,Keys key){
        if(test.Checked && new[]{Keys.W,Keys.A,Keys.S,Keys.D,Keys.Up,Keys.Down,Keys.Left,Keys.Right,Keys.Enter,Keys.Space,Keys.Escape}.Contains(key)){
            ui.Key((int)key);if(ui.Closed)test.Checked=false;else Draw();return true;
        }
        return base.ProcessCmdKey(ref msg,key);
    }
    Designer(Skin s,string path){
        skin=s;Width=1380;Height=830;WindowState=FormWindowState.Maximized;Font=new Font("Segoe UI",10);
        Controls.AddRange(new Control[]{canvas,tree,grid,status,bar});
        grid.Columns.Add("field","Property");grid.Columns.Add("value","Value");grid.Columns[0].ReadOnly=true;
        grid.CellEndEdit+=(o,e)=>{if(!busy && e.ColumnIndex==1){int row=e.RowIndex;Safe(()=>EditField(row));}};
        tree.AfterSelect+=(o,e)=>{if(!busy){selected=(Node)e.Node.Tag;Inspect();Draw();}};
        kind.Items.AddRange("button text title item icon list panel mask floating row column richText toggle toggleGroup slider progress separator scrollRect scrollbar pagination tabs dropdown spacer overlay close collapseTitle resizeToggle".Split(' '));kind.SelectedIndex=0;
        AddButton("New",()=>{if(Discard())LoadData(json.Serialize(new Node{type="window",width=480,height=360,pad=24}));});
        AddButton("Open",()=>{using(var f=new OpenFileDialog{Filter="Window layout|*.json"})if(f.ShowDialog()==DialogResult.OK && Discard()){var data=File.ReadAllText(f.FileName);Node.Parse(data);LoadData(data);saved=last;undo.Clear();Text=Text.TrimEnd('*');}});
        AddButton("Save as",Save);
        AddButton("Undo",()=>{if(undo.Count>0){string data=undo.Pop();last=null;LoadData(data);}});
        bar.Controls.Add(kind);AddButton("Add",Insert);AddButton("Up",()=>MoveNode(-1));AddButton("Down",()=>MoveNode(1));AddButton("Delete",()=>MoveNode(0));
        AddButton("Fill list",()=>Table(true));bar.Controls.Add(lang);AddButton("Translations",()=>Table(false));bar.Controls.Add(test);
        test.CheckedChanged+=(o,e)=>{grid.Enabled=tree.Enabled=!test.Checked;ResetView();status.Text=test.Checked?"Test mode   /   Esc returns to design":"Design mode";};
        lang.TextChanged+=(o,e)=>{if(!busy && root!=null)ResetView();};
        canvas.MouseDown+=(o,e)=>Safe(()=>MouseInput(e,true,false));canvas.MouseMove+=(o,e)=>Safe(()=>MouseInput(e,false,false));
        canvas.MouseUp+=(o,e)=>Safe(()=>MouseInput(e,false,true));canvas.MouseWheel+=(o,e)=>Safe(()=>MouseInput(e,false,false));
        FormClosing+=(o,e)=>e.Cancel=!Discard();
        LoadData(File.ReadAllText(path));saved=last;Text=Text.TrimEnd('*');
        status.Text="Select a control, drag its cyan corner to resize, or use Test to interact. Use @key for translated text.";
    }
    [STAThread] static void Main(string[] args){
        Application.EnableVisualStyles();
        string dir=AppDomain.CurrentDomain.BaseDirectory;
        using(var s=new Skin(args.Length>0?args[0]:Path.GetFullPath(Path.Combine(dir,".."))))
        using(var f=new Designer(s,Path.Combine(dir,"Sample.json"))){
            if(args.Length<2){Application.Run(f);return;}
            f.Check();
        }
    }
    void Check(){
        LoadData(last);lang.Text="ru-RU";ResetView();
        if(ui.Find("items").children[0].text!="Лечение")throw new Exception("translation");
        ui.RightClick(new Point(310,220));Draw();ui.Input(new Point(330,230),true,true,0,false);
        if(!ui.Find("items").hidden)throw new Exception("context");
        LoadData("{\"type\":\"window\",\"width\":400,\"height\":300,\"children\":[{\"type\":\"row\",\"children\":[{\"type\":\"slider\",\"id\":\"s\",\"height\":30},{\"type\":\"scrollbar\",\"id\":\"b\",\"width\":20,\"step\":5}]}]}");
        ui.Input(new Point(510,100),true,true,0,false);Draw();int before=ui.Find("b").value;
        ui.Key(83);Draw();ui.Key(40);Draw();if(ui.Find("b").value!=before+10)throw new Exception("scroll");
        ui.Key(87);Draw();ui.Key(38);Draw();if(ui.Find("b").value!=before)throw new Exception("reverse");
        ui.Key(37);Draw();ui.Key(68);Draw();if(ui.Find("s").value!=1)throw new Exception("focus");
        LoadData("{\"type\":\"window\",\"width\":400,\"height\":300,\"children\":[{\"type\":\"mask\",\"shape\":\"ellipse\",\"children\":[{\"type\":\"button\",\"action\":\"close\"}]}]}");
        ui.Input(new Point(124,94),true,true,0,false);if(ui.Closed)throw new Exception("mask edge");
        ui.Input(new Point(320,240),true,true,0,false);if(!ui.Closed)throw new Exception("mask center");
        Console.WriteLine("Designer checks passed");
    }
}
