// A small program with one of each thing a window can have: what Aibo's hand is tried out on. It
// writes down what happens to it.
//
// ledger.exe <log> [how much of it one sees, 0 to 1] [x, where nobody looks]
using System;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Text;
using System.Windows.Forms;

public class Ledger : Form {
    static string log;
    static double see = 1;
    static int aside;
    readonly ListBox entries = new ListBox();
    readonly TextBox who = new TextBox();
    readonly ComboBox kind = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList };
    readonly NumericUpDown sum = new NumericUpDown { Maximum = 1000000 };

    [STAThread]
    static void Main(string[] with) {
        log = with[0];
        if (with.Length > 1) see = double.Parse(with[1], CultureInfo.InvariantCulture);
        if (with.Length > 2) aside = int.Parse(with[2]);
        Application.EnableVisualStyles();
        Application.Run(new Ledger());
    }
    static void Told(string what) {
        lock (typeof(Ledger)) File.AppendAllText(log, what + "\n", new UTF8Encoding(false));
    }
    protected override bool ShowWithoutActivation { get { return true; } }

    Ledger() {
        Text = "달맞이 장부";
        Font = new Font("Segoe UI", 9f);
        ClientSize = new Size(900, 620);
        StartPosition = FormStartPosition.Manual;
        Location = new Point(aside == 0 ? 120 : aside, 80);
        Opacity = see;
        ShowInTaskbar = aside == 0;
        KeyPreview = true;
        Menus();
        Fields();
        Choices();
        Buttons();
        Lists();
        Pages();
        Drawing();
        KeyDown += (s, e) => {
            if (e.Control && e.KeyCode == Keys.S) Told("ctrl+s");
            if (e.KeyCode == Keys.F5) Told("f5");
        };
        FormClosing += (s, e) => Told("closing");
        FormClosed += (s, e) => Told("closed");
        Shown += (s, e) => Told("ready");
    }

    /// <summary>Puts it in the window, with a name for whoever cannot see it.</summary>
    T Add<T>(T control, int x, int y, int width, int height, string name = null, string id = null) where T : Control {
        control.Bounds = new Rectangle(x, y, width, height);
        if (name != null) control.AccessibleName = name;
        if (id != null) control.Name = id;
        Controls.Add(control);
        return control;
    }
    void Above(int x, int y, string text) {
        Controls.Add(new Label { Text = text, AutoSize = true, Location = new Point(x, y) });
    }

    void Menus() {
        var bar = new MenuStrip();
        var file = new ToolStripMenuItem("파일");
        file.DropDownItems.Add("새 장부", null, (s, e) => Told("menu new"));
        file.DropDownItems.Add("저장", null, (s, e) => Told("menu save"));
        file.DropDownItems.Add("모두 지우기", null, (s, e) => {
            Told("ask clear");
            Told("clear " + MessageBox.Show(this, "장부를 비울까요?", "장부 비우기", MessageBoxButtons.OKCancel));
        });
        bar.Items.Add(file);
        bar.Items.Add(new ToolStripMenuItem("도움말", null, (s, e) => Told("menu help")));
        MainMenuStrip = bar;
        Controls.Add(bar);
    }

    void Fields() {
        Above(20, 40, "이름");
        Add(who, 20, 60, 200, 26, "이름", "who");
        who.TextChanged += (s, e) => Told("name=" + who.Text);
        who.KeyDown += (s, e) => { if (e.KeyCode == Keys.Enter) Told("enter in name"); };

        Above(240, 40, "비밀번호");
        var pass = Add(new TextBox { UseSystemPasswordChar = true }, 240, 60, 110, 26, "비밀번호", "pass");
        pass.TextChanged += (s, e) => Told("pass=" + pass.Text);

        Above(20, 95, "메모");
        var memo = Add(
            new TextBox { Multiline = true, AcceptsReturn = true, ScrollBars = ScrollBars.Vertical },
            20, 115, 320, 80, "메모", "memo");
        memo.TextChanged += (s, e) => Told("memo=" + memo.Text.Replace("\r\n", "|"));

        Above(360, 40, "날짜");
        var day = Add(new DateTimePicker { Value = new DateTime(2026, 1, 31, 10, 20, 0) }, 360, 60, 200, 26, "날짜", "day");
        day.ValueChanged += (s, e) => Told("day=" + day.Value.ToString("yyyy-MM-dd HH:mm"));

        // Here Enter sends, as it does where people write to each other.
        var chat = Add(new TextBox { Multiline = true }, 640, 540, 230, 40, "메시지 입력", "chat");
        chat.KeyDown += (s, e) => {
            if (e.KeyCode != Keys.Enter || e.Shift) return;
            Told("sent=" + chat.Text);
            e.SuppressKeyPress = true;
        };
    }

    void Choices() {
        var tick = Add(new CheckBox { Text = "알림 받기" }, 20, 205, 120, 24);
        tick.CheckedChanged += (s, e) => Told("tick=" + tick.Checked);
        int x = 150;
        foreach (var way in new[] { "현금", "카드" }) {
            var one = Add(new RadioButton { Text = way }, x, 205, 70, 24);
            one.CheckedChanged += (s, e) => { if (one.Checked) Told("way=" + one.Text); };
            x += 75;
        }
        Above(20, 240, "분류");
        Add(kind, 20, 260, 150, 26, "분류", "kind");
        kind.Items.AddRange(new object[] { "식비", "교통", "문화생활", "공과금" });
        kind.SelectedIndex = 0;
        kind.SelectedIndexChanged += (s, e) => Told("kind=" + kind.Text);

        Above(190, 240, "가게");
        var shop = Add(new ComboBox(), 190, 260, 150, 26, "가게", "shop");
        shop.Items.AddRange(new object[] { "시장", "편의점" });
        shop.TextChanged += (s, e) => Told("shop=" + shop.Text);

        Above(20, 295, "금액");
        Add(sum, 20, 315, 120, 26, "금액", "sum");
        sum.ValueChanged += (s, e) => Told("sum=" + sum.Value);

        var day = Add(new DateTimePicker { Format = DateTimePickerFormat.Short }, 190, 315, 150, 26, "날짜", "day");
        day.ValueChanged += (s, e) => Told("day=" + day.Value.ToString("yyyy-MM-dd"));

        var goal = Add(new TrackBar { Maximum = 100 }, 20, 395, 200, 40, "목표", "goal");
        goal.ValueChanged += (s, e) => Told("goal=" + goal.Value);
    }

    void Buttons() {
        Add(new Button { Text = "추가" }, 20, 355, 90, 30).Click += (s, e) => {
            Told("add " + sum.Value);
            entries.Items.Add((who.Text + " " + kind.Text).Trim());
        };
        Add(new Button { Text = "내역 삭제" }, 120, 355, 90, 30).Click += (s, e) => {
            Told("ask delete");
            Told("delete " + MessageBox.Show(this, "선택한 내역을 삭제할까요?", "장부", MessageBoxButtons.YesNo));
        };
        Add(new Button { Text = "마감", Enabled = false }, 220, 355, 90, 30);
        Add(new LinkLabel { Text = "지난달 보기" }, 320, 360, 90, 24).LinkClicked += (s, e) => Told("link");
        Add(new Button { Text = "설정…" }, 20, 440, 90, 30).Click += (s, e) => Settings();
    }
    void Settings() {
        var window = new Form {
            Text = "장부 설정", ClientSize = new Size(300, 160), Owner = this,
            StartPosition = FormStartPosition.CenterParent, Opacity = see
        };
        var save = new CheckBox { Text = "자동 저장", Bounds = new Rectangle(20, 20, 150, 24) };
        save.CheckedChanged += (s, e) => Told("auto=" + save.Checked);
        var done = new Button { Text = "확인", Bounds = new Rectangle(20, 80, 80, 28) };
        done.Click += (s, e) => { Told("settings ok"); window.Close(); };
        window.Controls.Add(save);
        window.Controls.Add(done);
        window.Show(this);
    }

    void Lists() {
        Add(entries, 380, 60, 260, 120, "내역", "entries");
        entries.Items.AddRange(new object[] { "김밥 식비", "버스 교통" });
        entries.SelectedIndexChanged += (s, e) => Told("entry=" + entries.Text);
        entries.DoubleClick += (s, e) => Told("open entry " + entries.Text);
        var more = new ContextMenuStrip();
        more.Items.Add("복사하기", null, (s, e) => Told("copy"));
        more.Items.Add("이름 바꾸기", null, (s, e) => Told("rename"));
        entries.ContextMenuStrip = more;

        var tree = Add(new TreeView(), 660, 60, 210, 120, "연도", "tree");
        var year = tree.Nodes.Add("2026");
        year.Nodes.Add("11월");
        year.Nodes.Add("12월");
        var old = tree.Nodes.Add("지난 해");
        for (int i = 1; i <= 60; i++) old.Nodes.Add("기록 " + i);
        tree.AfterSelect += (s, e) => Told("tree=" + e.Node.Text);
        tree.AfterExpand += (s, e) => Told("unfold=" + e.Node.Text);
    }

    void Pages() {
        var short1 = new TabPage("요약");
        short1.Controls.Add(new Label { Text = "이번 달 합계 128,400원", AutoSize = true, Location = new Point(10, 10) });

        var rows = new ListView {
            Name = "rows", AccessibleName = "전체 내역", View = View.Details, FullRowSelect = true, Dock = DockStyle.Fill
        };
        rows.Columns.Add("날짜", 100);
        rows.Columns.Add("내용", 200);
        rows.Columns.Add("금액", 100);
        for (int i = 1; i <= 150; i++)
            rows.Items.Add(new ListViewItem(new[] { "12월 " + (i % 28 + 1) + "일", "내용 " + i, (i * 700) + "원" }));
        rows.SelectedIndexChanged += (s, e) => {
            if (rows.SelectedItems.Count > 0) Told("row=" + rows.SelectedItems[0].SubItems[1].Text);
        };
        rows.ItemActivate += (s, e) => Told("open row=" + rows.SelectedItems[0].SubItems[1].Text);
        var long1 = new TabPage("긴 목록");
        long1.Controls.Add(rows);

        var names = new ListBox { Name = "names", AccessibleName = "이름 목록", Dock = DockStyle.Fill };
        for (int i = 1; i <= 5000; i++) names.Items.Add("이름 " + i);
        names.SelectedIndexChanged += (s, e) => Told("picked=" + names.Text);
        var huge = new TabPage("이름들");
        huge.Controls.Add(names);

        var tabs = Add(new TabControl(), 380, 200, 490, 180);
        tabs.TabPages.AddRange(new[] { short1, long1, huge });
        tabs.SelectedIndexChanged += (s, e) => Told("tab=" + tabs.SelectedTab.Text);
    }

    /// <summary>Something that says nothing of what is in it, like the picture of a game.</summary>
    void Drawing() {
        var chart = new Panel { AccessibleRole = AccessibleRole.None, BackColor = Color.SteelBlue };
        Add(chart, 380, 400, 240, 180, null, "chart");
        chart.MouseDown += (s, e) =>
            Told("chart " + e.Button + " " + e.X / 24 + "," + e.Y / 18 + (e.Clicks > 1 ? " twice" : ""));
        chart.MouseWheel += (s, e) => Told("wheel " + Math.Sign(e.Delta));
    }
}
