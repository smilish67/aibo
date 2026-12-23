using System;
using System.Drawing;
using System.Runtime.InteropServices;

namespace Aibo {
// UI Automation of Windows. Only the used places of each table have a name.
[ComImport, Guid("34723aff-0c9d-49d0-9896-7ab52df8cd8a"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAutomation {
    void _0(); void _1(); void _2();
    IElement ElementFromHandle(IntPtr window);
    void _4();
    IElement GetFocusedElement();
    void _6();
    IElement ElementFromHandleBuildCache(IntPtr window, ICache cache);
    void _8(); void _9(); void _10();
    IWalker Walker();
    void _12(); void _13(); void _14();
    ICondition ControlView();
    void _16();
    ICache CreateCache();
    ICondition Always();
    void _19();
    ICondition Has(int property, object value);
    void _21();
    ICondition Both(ICondition one, ICondition other);
    void _23(); void _24();
    ICondition Either(ICondition one, ICondition other);
    void _26(); void _27();
    ICondition Not(ICondition it);
    void _29(); void _30(); void _31(); void _32(); void _33(); void _34(); void _35(); void _36();
    void _37(); void _38(); void _39(); void _40(); void _41(); void _42(); void _43(); void _44();
    void _45(); void _46(); void _47(); void _48(); void _49(); void _50(); void _51(); void _52();
    void _53();
    IElement ElementFromOldBuildCache([MarshalAs(UnmanagedType.IUnknown)] object old, int child, ICache cache);
    void _55();
    void SetAutoFocus(int on);
    void _57();
    void SetConnectionTimeout(uint ms);
    void _59();
    void SetTransactionTimeout(uint ms);
}
[ComImport, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IElement {
    void SetFocus();
    [return: MarshalAs(UnmanagedType.SafeArray, SafeArraySubType = VarEnum.VT_I4)] int[] RuntimeId();
    void _2();
    IElements FindAll(int scope, ICondition condition);
    void _4();
    IElements FindAllBuildCache(int scope, ICondition condition, ICache cache);
    IElement Updated(ICache cache);
    object Now(int property);
    void _8();
    object Read(int property);
    void _10(); void _11(); void _12();
    [return: MarshalAs(UnmanagedType.IUnknown)] object Pattern(int pattern);
    void _14(); void _15();
    IElements CachedChildren();
    void _17(); void _18(); void _19(); void _20(); void _21(); void _22(); void _23(); void _24();
    void _25(); void _26(); void _27(); void _28(); void _29(); void _30(); void _31(); void _32();
    void _33(); void _34(); void _35(); void _36(); void _37(); void _38(); void _39(); void _40();
    void _41(); void _42(); void _43(); void _44(); void _45(); void _46(); void _47(); void _48();
    void _49(); void _50(); void _51(); void _52(); void _53(); void _54(); void _55(); void _56();
    void _57(); void _58(); void _59(); void _60(); void _61(); void _62(); void _63(); void _64();
    void _65(); void _66(); void _67(); void _68(); void _69(); void _70(); void _71(); void _72();
    void _73(); void _74(); void _75(); void _76(); void _77(); void _78(); void _79(); void _80();
    int ClickablePoint(out Point at);
}
[ComImport, Guid("414c3cdc-856b-4f5b-8538-3131c6302550"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IGrid {
    IElement Item(int row, int column);
    int Rows();
    int Columns();
}
[ComImport, Guid("8471df34-aee0-4a01-a7de-7db9af12c296"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IElement3 {
    void _0(); void _1(); void _2(); void _3(); void _4(); void _5(); void _6(); void _7(); void _8();
    void _9(); void _10(); void _11(); void _12(); void _13(); void _14(); void _15(); void _16();
    void _17(); void _18(); void _19(); void _20(); void _21(); void _22(); void _23(); void _24();
    void _25(); void _26(); void _27(); void _28(); void _29(); void _30(); void _31(); void _32();
    void _33(); void _34(); void _35(); void _36(); void _37(); void _38(); void _39(); void _40();
    void _41(); void _42(); void _43(); void _44(); void _45(); void _46(); void _47(); void _48();
    void _49(); void _50(); void _51(); void _52(); void _53(); void _54(); void _55(); void _56();
    void _57(); void _58(); void _59(); void _60(); void _61(); void _62(); void _63(); void _64();
    void _65(); void _66(); void _67(); void _68(); void _69(); void _70(); void _71(); void _72();
    void _73(); void _74(); void _75(); void _76(); void _77(); void _78(); void _79(); void _80();
    void _81(); void _82(); void _83(); void _84(); void _85(); void _86(); void _87();
    void ShowContextMenu();
}
[ComImport, Guid("b32a92b5-bc25-4078-9c08-d7ee95c48e03"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICache {
    void AddProperty(int property);
    void _1(); void _2(); void _3();
    void SetScope(int scope);
    void _5();
    void SetFilter(ICondition filter);
}
[ComImport, Guid("14314595-b4bc-4055-95f2-58f2e42c9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IElements {
    int Length();
    IElement At(int index);
}
[ComImport, Guid("fb377fbe-8ea6-46d5-9c73-6499642d3059"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IInvoke {
    void Invoke();
}
[ComImport, Guid("a94cd8b1-0844-4cd6-9d2d-640537ab39e9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IValue {
    void SetValue([MarshalAs(UnmanagedType.BStr)] string value);
    [return: MarshalAs(UnmanagedType.BStr)] string Value();
    int ReadOnly();
}
[ComImport, Guid("94cf8058-9b8d-4ab9-8bfd-4cd0a33c8c70"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IToggle {
    void Toggle();
}
[ComImport, Guid("619be086-1f4e-4ee4-bafa-210128738730"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IExpand {
    void Expand();
    void Collapse();
    int State();
}
[ComImport, Guid("a8efa66a-0fda-421a-9194-38021f3578ea"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISelect {
    void Select();
}
[ComImport, Guid("88f4d42a-e881-459d-a77c-73bbbb7e02dc"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IScroll {
    void Scroll(int across, int down);
    void SetPercent(double across, double down);
    void _2(); void _3(); void _4(); void _5(); void _6();
    int Vertically();
}
[ComImport, Guid("b488300f-d015-4f19-9c29-bb595e3645ef"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IScrollItem {
    void ScrollIntoView();
}
[ComImport, Guid("59213f4f-7346-49e5-b120-80555987a148"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IRange {
    void SetValue(double value);
}
[ComImport, Guid("32eba289-3583-42c9-9c59-3b6d9a1e9b6a"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IText {
    void _0(); void _1(); void _2(); void _3();
    ITextRange Document();
}
[ComImport, Guid("a543cc6a-f4ae-494b-8239-c814481187a8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ITextRange {
    void _0(); void _1(); void _2(); void _3(); void _4(); void _5(); void _6(); void _7(); void _8();
    [return: MarshalAs(UnmanagedType.BStr)] string GetText(int most);
}
[ComImport, Guid("828055ad-355b-4435-86d5-3b51c14a9b1b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ILegacy {
    void Select(int how);
    void DoDefaultAction();
}
[ComImport, Guid("0faef453-9208-43ef-bbb2-3b485177864f"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IWindow {
    void Close();
}
[ComImport, Guid("4042c624-389c-4afc-a630-9df854a541fc"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IWalker {
    IElement Parent(IElement of);
}
[ComImport, Guid("c690fdb2-27a8-423c-812d-429773c9084e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IStore {
    IElement Find(IElement after, int property, object value);
}
[ComImport, Guid("6ba3d7a6-04cf-4f11-8793-a8d1cde9969f"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAsleep {
    void Wake();
}
[ComImport, Guid("352ffba8-0973-437c-a61f-f64cafd81df9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICondition { }
}
