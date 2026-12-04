import com.yang.workbench.ShiftRule;

import java.util.HashMap;
import java.util.Map;

/** 班表轮转等值断言：与 web 端 wkRosterOn 的口径逐条对齐（纯 JVM，无 Android 依赖）。 */
public class ShiftTest {

    private static int pass = 0, fail = 0;

    private static void eq(String name, Object got, Object want) {
        if (String.valueOf(got).equals(String.valueOf(want))) {
            pass++;
            System.out.println("  ok   " + name);
        } else {
            fail++;
            System.out.println("  FAIL " + name + "：got=" + got + " want=" + want);
        }
    }

    public static void main(String[] args) {
        int[] pat = {1, 2, 0, 0};
        String start = "2026-11-25";
        Map<String, Integer> ov = new HashMap<>();

        eq("第 1 天 → 白班", ShiftRule.typeIdOn(pat, start, "", ov, "2026-11-25"), 1);
        eq("第 2 天 → 夜班", ShiftRule.typeIdOn(pat, start, "", ov, "2026-11-26"), 2);
        eq("第 3 天 → 休", ShiftRule.typeIdOn(pat, start, "", ov, "2026-11-27"), 0);
        eq("第 4 天 → 休", ShiftRule.typeIdOn(pat, start, "", ov, "2026-11-28"), 0);
        eq("第 5 天回到白班", ShiftRule.typeIdOn(pat, start, "", ov, "2026-11-29"), 1);
        eq("开始日之前不算", ShiftRule.typeIdOn(pat, start, "", ov, "2026-11-24"), 0);

        ov.put("2026-11-26", 0);
        eq("调班覆盖轮转（夜→休）", ShiftRule.typeIdOn(pat, start, "", ov, "2026-11-26"), 0);
        ov.clear();

        ShiftRule.Next n = ShiftRule.next(pat, start, "", ov, "2026-11-27", 5);
        eq("下一班日期", n == null ? "null" : n.day, "2026-11-29");
        eq("下一班类型", n == null ? -1 : n.typeId, 1);
        eq("还差几天", n == null ? -1 : n.inDays, 2);

        eq("轮转文案", ShiftRule.ruleText("白夜休休", pat, start), "白夜休休 · 自 11/25 起 4 天一轮");
        eq("连续上班天数", ShiftRule.streak(pat, start, "", ov, "2026-11-26"), 2);
        eq("休日连续上班为 0", ShiftRule.streak(pat, start, "", ov, "2026-11-27"), 0);
        eq("周日文案", ShiftRule.weekCn("2026-11-29"), "周日");
        eq("跨月加天", ShiftRule.addDays("2026-11-30", 1), "2026-12-01");
        eq("天数差", ShiftRule.daysBetween("2026-11-25", "2026-12-04"), 9);

        System.out.println("结果：pass=" + pass + " fail=" + fail);
        if (fail > 0) System.exit(1);
    }
}
