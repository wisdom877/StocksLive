import com.yang.workbench.Rules;
import java.util.*;

/** 纯 JVM 单测：到点提醒的「同分钟合并」规则（无 Android 依赖）。 */
public class RulesTest {
    static int pass = 0, fail = 0;
    static void check(String name, boolean ok, String detail) {
        if (ok) { pass++; System.out.println("  ok   " + name); }
        else { fail++; System.out.println("  FAIL " + name + " → " + detail); }
    }
    public static void main(String[] a) {
        long now = Rules.parse("2026-12-04 09:00");
        List<Rules.Item> items = new ArrayList<>();
        items.add(new Rules.Item("A", "2026-12-04 10:00", false));
        items.add(new Rules.Item("B", "2026-12-04 10:00", false));
        items.add(new Rules.Item("C", "2026-12-04 10:00", false));
        items.add(new Rules.Item("D", "2026-12-04 10:00", false));
        items.add(new Rules.Item("E", "2026-12-04 11:30", false));
        items.add(new Rules.Item("已完成", "2026-12-04 10:00", true));
        items.add(new Rules.Item("已过期", "2026-12-03 10:00", false));
        items.add(new Rules.Item("超范围", "2026-12-09 10:00", false));

        LinkedHashMap<String, List<String>> g = Rules.groupByMinute(items, now, Rules.DAY);
        check("同分钟合并为 1 组", g.size() == 2, "组数=" + g.size());
        check("10:00 组含 4 项", g.containsKey("2026-12-04 10:00") && g.get("2026-12-04 10:00").size() == 4,
                String.valueOf(g.get("2026-12-04 10:00")));
        check("已完成不进排程", !g.get("2026-12-04 10:00").contains("已完成"), "含已完成");
        check("已过期不进排程", !g.keySet().contains("2026-12-03 10:00"), "含过期");
        check("超 24h 不进排程", !g.keySet().contains("2026-12-09 10:00"), "含超范围");
        check("标题 4 项", Rules.title(4).equals("4 项日程到点"), Rules.title(4));
        check("标题单条", Rules.title(1).equals("日程到点"), Rules.title(1));
        check("正文前 3 项 + 等 N 项", Rules.digest(g.get("2026-12-04 10:00")).equals("A、B、C 等 4 项"),
                Rules.digest(g.get("2026-12-04 10:00")));
        check("正文 2 项不加等", Rules.digest(Arrays.asList("A", "B")).equals("A、B"),
                Rules.digest(Arrays.asList("A", "B")));

        System.out.println("结果：pass=" + pass + " fail=" + fail);
        if (fail > 0) System.exit(1);
    }
}
