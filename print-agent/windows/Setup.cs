using System;
using System.IO;
using System.Drawing;
using System.Reflection;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace SupplyPrintSetup {
 static class Program {
  static string Option(string[] args,string key,string fallback){int n=Array.IndexOf(args,key);return n>=0&&n+1<args.Length?args[n+1]:fallback;}
  [STAThread] static int Main(string[] args){
   Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
   string folder=Option(args,"--destination",Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"supply","PrintAgent"));
   string desktop=Option(args,"--desktop",Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory));
   string menu=Option(args,"--start-menu",Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),"supply"));
   try {
    if(Array.IndexOf(args,"--quiet")>=0){Install(folder,desktop,menu,true,Array.IndexOf(args,"--no-launch")<0);return 0;}
    using(var form=new Form{Text="Установка supply — печать",ClientSize=new Size(490,270),FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,StartPosition=FormStartPosition.CenterScreen,Font=new Font("Segoe UI",10),Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath)}){
     form.Controls.Add(new Label{Text="Печатный агент supply",Font=new Font("Segoe UI",16,FontStyle.Bold),AutoSize=true,Left=24,Top=22});
     form.Controls.Add(new Label{Text="Печать этикеток с сайта supplyteam.ru.\nНастройки принтера и история заданий сохранятся.",AutoSize=true,Left=26,Top=65});
     form.Controls.Add(new TextBox{Text=folder,ReadOnly=true,Left=26,Top=117,Width=437});
     var shortcut=new CheckBox{Text="Создать ярлык на рабочем столе",Checked=true,AutoSize=true,Left=26,Top=153};
     var launch=new CheckBox{Text="Запустить после установки",Checked=true,AutoSize=true,Left=26,Top=182};
     var install=new Button{Text="Установить",Left=335,Top=222,Width=128,Height=32};
     form.Controls.Add(shortcut);form.Controls.Add(launch);form.Controls.Add(install);form.AcceptButton=install;
     install.Click+=(s,e)=>{install.Enabled=false;try{Install(folder,desktop,menu,shortcut.Checked,launch.Checked);MessageBox.Show("Агент установлен. Запускайте его через ярлык «supply — печать».\nПосле запуска он работает в трее Windows.","supply",MessageBoxButtons.OK,MessageBoxIcon.Information);form.Close();}catch(Exception ex){MessageBox.Show("Не удалось завершить установку. Если агент уже запущен из этой папки, завершите его через меню в трее и повторите.\n\n"+ex.Message,"supply",MessageBoxButtons.OK,MessageBoxIcon.Error);install.Enabled=true;}};
     Application.Run(form);
    }
    return 0;
   }catch(Exception e){if(Array.IndexOf(args,"--quiet")<0)MessageBox.Show(e.Message,"supply — установка",MessageBoxButtons.OK,MessageBoxIcon.Error);return 1;}
  }
  static void Install(string folder,string desktop,string menu,bool desktopShortcut,bool launch){
   folder=Path.GetFullPath(folder);Directory.CreateDirectory(folder);string target=Path.Combine(folder,"supply-print-agent.exe");
   byte[] bytes;using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("SupplyPrintAgent.exe")){using(var memory=new MemoryStream()){stream.CopyTo(memory);bytes=memory.ToArray();}}
   bool same=false;if(File.Exists(target)){byte[] old=File.ReadAllBytes(target);same=old.Length==bytes.Length;if(same)for(int n=0;n<bytes.Length;n++)if(old[n]!=bytes[n]){same=false;break;}}
   if(!same){string temp=target+".new";File.WriteAllBytes(temp,bytes);if(File.Exists(target))File.Replace(temp,target,null);else File.Move(temp,target);}
   Directory.CreateDirectory(menu);Shortcut(Path.Combine(menu,"supply — печать.lnk"),target);
   if(desktopShortcut){Directory.CreateDirectory(desktop);Shortcut(Path.Combine(desktop,"supply — печать.lnk"),target);}
   if(launch)Process.Start(new ProcessStartInfo(target){WorkingDirectory=folder,UseShellExecute=true,WindowStyle=ProcessWindowStyle.Hidden});
  }
  static void Shortcut(string path,string target){
   object shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));object link=null;
   try{link=shell.GetType().InvokeMember("CreateShortcut",BindingFlags.InvokeMethod,null,shell,new object[]{path});Type type=link.GetType();
    type.InvokeMember("TargetPath",BindingFlags.SetProperty,null,link,new object[]{target});
    type.InvokeMember("WorkingDirectory",BindingFlags.SetProperty,null,link,new object[]{Path.GetDirectoryName(target)});
    type.InvokeMember("Description",BindingFlags.SetProperty,null,link,new object[]{"Печатный агент supply"});
    type.InvokeMember("IconLocation",BindingFlags.SetProperty,null,link,new object[]{target+",0"});
    type.InvokeMember("Save",BindingFlags.InvokeMethod,null,link,null);
   }finally{if(link!=null)Marshal.FinalReleaseComObject(link);Marshal.FinalReleaseComObject(shell);}
  }
 }
}
