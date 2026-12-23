import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuickAdd, type QuickAddContext, type QuickAddResult } from '../src/quick-add.ts';

const COURSES = [
  '高等数学A(上)', '大学物理', '大学英语', '线性代数', '数据结构', '计算机网络', '马克思主义基本原理',
  'C语言程序设计', '大学物理实验', '数据库原理', '体育', '概率论与数理统计', '形势与政策',
].map((name) => ({ id: name, name }));

const SLOTS = [
  ['08:00', '08:45'], ['08:55', '09:40'], ['10:00', '10:45'], ['10:55', '11:40'], ['14:00', '14:45'],
  ['14:55', '15:40'], ['16:00', '16:45'], ['16:55', '17:40'], ['19:00', '19:45'], ['19:55', '20:40'],
].map(([start = '', end = ''], index) => ({ period_no: index + 1, start_time: start, end_time: end }));

/** 2026-10-21 周三 10:00，学期第 7 周 */
const CONTEXT: QuickAddContext = {
  today: '2026-10-21',
  clock: '10:00',
  courses: COURSES,
  semesterStart: '2026-09-07',
  slots: SLOTS,
};

type Expected = Partial<QuickAddResult>;
type Case = readonly [text: string, expected: Expected, context?: Partial<QuickAddContext>];

function verify(cases: readonly Case[]): void {
  for (const [text, expected, context] of cases) {
    const result = parseQuickAdd(text, { ...CONTEXT, ...context });
    const actual = Object.fromEntries(Object.keys(expected).map((key) => [key, result[key as keyof QuickAddResult]]));
    assert.deepEqual(actual, expected, `「${text}」${context === undefined ? '' : ` ${JSON.stringify(context)}`}`);
  }
}

/** 整句都是标题，没有日期与时刻 */
const plain = (text: string): Case => [text, { title: text, date: null, startTime: null, endTime: null, periodStart: null }];

test('整句：日期、时刻、类型、课程、地点与提醒一起识别', () => {
  verify([
    ['周五下午三点交高数作业', {
      title: '交高数作业', kind: 'homework', date: '2026-10-23', startTime: '15:00', endTime: null,
      periodStart: null, periodEnd: null, courseId: '高等数学A(上)', location: null, advance: null,
    }],
    ['第十八周星期三 14:30-16:30 高等数学期末考试 @教一101 提前一天提醒', {
      title: '高等数学期末考试', kind: 'exam', date: '2027-01-06', startTime: '14:30', endTime: '16:30',
      periodStart: null, periodEnd: null, courseId: '高等数学A(上)', location: '教一101', advance: 1440,
    }],
    ['明天第3、4节大物实验', {
      title: '大物实验', kind: 'lab', date: '2026-10-22', startTime: '10:00', endTime: '11:40',
      periodStart: 3, periodEnd: 4, courseId: '大学物理实验',
    }],
    ['高数期中考试周六上午9:00-11:00', { title: '高数期中考试', kind: 'exam', date: '2026-10-24', startTime: '09:00', endTime: '11:00' }],
    ['2026-11-01 08:30 数据库考试', { title: '数据库考试', date: '2026-11-01', startTime: '08:30', courseId: '数据库原理' }],
    ['高数作业 周五 23:59 截止', { title: '高数作业', kind: 'homework', date: '2026-10-23', startTime: '23:59' }],
    ['今晚十点前交线代作业', { title: '交线代作业', date: '2026-10-21', startTime: '22:00', courseId: '线性代数' }],
    ['下午5点半在操场集合', { title: '在操场集合', date: '2026-10-21', startTime: '17:30' }],
  ]);
});

test('日期：今天、明天、后天，跨月跨年', () => {
  verify([
    ['今天交作业', { date: '2026-10-21' }],
    ['明天去教务处交材料', { date: '2026-10-22' }],
    ['后天考试', { date: '2026-10-23' }],
    ['大后天下午答辩', { date: '2026-10-24', startTime: '14:00' }],
    ['明天交', { date: '2027-01-01' }, { today: '2026-12-31' }],
    ['明天交', { date: '2027-03-01' }, { today: '2027-02-28' }],
    ['三天后交思政论文', { date: '2026-10-24', title: '交思政论文' }],
    ['两周后小测', { date: '2026-11-04', kind: 'exam' }],
    ['10天后体测', { date: '2027-01-08' }, { today: '2026-12-29' }],
  ]);
});

test('日期：周几取今天或以后最近的一次，今天时刻已过顺延一周', () => {
  const friday = { today: '2026-10-23' };
  verify([
    ['周五下午三点交作业', { date: '2026-10-23' }, { ...friday, clock: '14:00' }],
    ['周五下午三点交作业', { date: '2026-10-23' }, { ...friday, clock: '15:00' }],
    ['周五下午三点交作业', { date: '2026-10-30' }, { ...friday, clock: '16:00' }],
    ['周五交作业', { date: '2026-10-23' }, { ...friday, clock: '23:00' }],
    ['这周五下午三点交作业', { date: '2026-10-23' }, { ...friday, clock: '16:00' }],
    ['周三上午九点开会', { date: '2026-10-28' }],
    ['礼拜五晚上聚餐', { date: '2026-10-23', startTime: '19:00', title: '聚餐' }],
    ['星期天上午10点志愿活动', { date: '2026-10-25', startTime: '10:00', title: '志愿活动' }],
    ['周天打球', { date: '2026-10-25' }],
    ['周末大扫除', { date: '2026-10-24' }],
    ['周日开会', { date: '2027-01-03' }, { today: '2026-12-30' }],
    ['周日记得交作业', { date: '2026-10-25', title: '交作业' }],
  ]);
});

test('日期：本周、下周与下下周按周一起算', () => {
  verify([
    ['下周二上午八点英语考试', { date: '2026-10-27', startTime: '08:00', courseId: '大学英语' }],
    ['下下周一交数据结构课程设计', { date: '2026-11-02', courseId: '数据结构' }],
    ['下个星期三交作业', { date: '2026-10-28' }],
    ['下周末去爬山', { date: '2026-10-31' }],
    ['本周一补交作业', { date: '2026-10-19' }],
    ['下周一开会', { date: '2026-10-26' }, { today: '2026-10-25' }],
    ['下周日聚会', { date: '2026-11-01' }, { today: '2026-10-25' }],
    ['下周一开会', { date: '2026-11-02' }, { today: '2026-10-26' }],
  ]);
});

test('日期：第 N 周按学期第一周推算，没有学期时不填', () => {
  verify([
    ['第18周周五下午考高数', { date: '2027-01-08', startTime: '14:00', title: '考高数' }],
    ['第三周周一开会', { date: '2026-09-21' }],
    ['8周周四实验', { date: '2026-10-29' }],
    ['第2周周日返校', { date: '2026-09-20' }, { semesterStart: '2026-09-09' }],
    ['第3周交报告', { date: null, title: '第3周交报告' }],
  ]);
});

test('日期：月日、几号与月底取以后最近的一次', () => {
  verify([
    ['12月19号六级', { date: '2026-12-19', kind: 'exam', title: '六级' }],
    ['十月二十五号考试', { date: '2026-10-25' }],
    ['10月25的考试', { date: '2026-10-25', title: '考试' }],
    ['1/5 期末考试', { date: '2027-01-05', title: '期末考试' }],
    ['1月3日开会', { date: '2027-01-03' }, { today: '2026-12-30' }],
    ['10月21日交', { date: '2026-10-21' }],
    ['2026年11月1日考试', { date: '2026-11-01' }],
    ['25号交论文', { date: '2026-10-25', title: '交论文' }],
    ['3号下午考试', { date: '2026-11-03', startTime: '14:00' }],
    ['5号交房租', { date: '2027-01-05' }, { today: '2026-12-20' }],
    ['31号交钱', { date: '2026-12-31' }, { today: '2026-11-05' }],
    ['31号交', { date: '2027-03-31' }, { today: '2027-02-01' }],
    ['月底前交实验报告', { date: '2026-10-31', title: '交实验报告' }],
    ['月底交', { date: '2028-02-29' }, { today: '2028-02-10' }],
  ]);
});

test('时刻：上下午、半与一刻、口语写法', () => {
  verify([
    ['七点半起床跑步', { startTime: '07:30', date: '2026-10-22' }],
    ['七点三刻集合', { startTime: '07:45' }],
    ['下午3点一刻开会', { startTime: '15:15', title: '开会' }],
    ['明天下午三点四十五分开会', { startTime: '15:45', title: '开会' }],
    ['三点十分上课', { startTime: '15:10', date: '2026-10-21' }],
    ['8点05开会', { startTime: '08:05' }],
    ['二十点三十分开会', { startTime: '20:30' }],
    ['五点前交', { startTime: '17:00' }],
    ['晚上8:30开班会', { startTime: '20:30', title: '开班会' }],
    ['明早八点体测', { startTime: '08:00', date: '2026-10-22' }],
    ['后天晚8点开会', { startTime: '20:00', date: '2026-10-23' }],
    ['中午一点开会', { startTime: '13:00' }],
    ['明天凌晨三点看球', { startTime: '03:00', date: '2026-10-22' }],
    ['20:00线上会议', { startTime: '20:00', date: '2026-10-21' }],
  ]);
});

test('时刻：12 点与 24 点', () => {
  verify([
    ['12点吃饭', { startTime: '12:00', date: '2026-10-21' }],
    ['中午12点半取外卖', { startTime: '12:30' }],
    ['今晚12点截止交作业', { startTime: '23:59', date: '2026-10-21', title: '交作业' }],
    ['明天24:00截止交作业', { startTime: '23:59', date: '2026-10-22' }],
    ['明天凌晨12点抢课', { startTime: '00:00', date: '2026-10-22' }],
    ['25:00开会', { startTime: null, date: null, title: '25:00开会' }],
    ['12:60开会', { startTime: null, date: null }],
  ]);
});

test('时刻：区间沿用前面的上下午，跨过中午', () => {
  verify([
    ['晚上7点到9点半选修课', { startTime: '19:00', endTime: '21:30', title: '选修课' }],
    ['明天下午三点半至四点半面试', { startTime: '15:30', endTime: '16:30' }],
    ['下午1:30-3:30物理实验', { startTime: '13:30', endTime: '15:30' }],
    ['2点到4点讲座', { startTime: '14:00', endTime: '16:00' }],
    ['上午10点到下午2点志愿者', { startTime: '10:00', endTime: '14:00' }],
    ['9点到1点志愿者', { startTime: '09:00', endTime: '13:00' }],
    ['19:00–20:30讲座', { startTime: '19:00', endTime: '20:30' }],
    ['周六9点~11点高数期中', { startTime: '09:00', endTime: '11:00', title: '高数期中' }],
    ['晚上10点到12点自习', { startTime: '22:00', endTime: '23:59' }],
    ['22点到1点值班', { startTime: '22:00', endTime: null }],
  ]);
});

test('时刻：节次取作息表，表里没有时留在标题', () => {
  verify([
    ['周四5-6节体育课', { date: '2026-10-22', startTime: '14:00', endTime: '15:40', periodStart: 5, periodEnd: 6, title: '体育课' }],
    ['周五第3到4节考试', { startTime: '10:00', endTime: '11:40', periodStart: 3, periodEnd: 4 }],
    ['周四第一、二节英语考试', { startTime: '08:00', endTime: '09:40', periodStart: 1, periodEnd: 2, title: '英语考试' }],
    ['第1节交作业', { startTime: '08:00', endTime: '08:45', periodStart: 1, periodEnd: 1, date: '2026-10-22' }],
    ['第11节晚课', { startTime: null, periodStart: null, title: '第11节晚课' }],
    ['周四第1节考试', { startTime: null, periodStart: null, date: '2026-10-22' }, { slots: [] }],
  ]);
});

test('时刻：只写时段填常用时刻，只写时刻且已过算明天', () => {
  verify([
    ['周五下午开班会', { startTime: '14:00' }],
    ['明天中午前交体育作业', { startTime: '12:00', title: '交体育作业' }],
    ['明晚看电影', { startTime: '19:00', date: '2026-10-22' }],
    ['周五晚聚餐', { startTime: '19:00' }],
    ['傍晚散步', { startTime: '18:00' }],
    ['9点开会', { startTime: '09:00', date: '2027-01-01' }, { today: '2026-12-31' }],
    ['今天9点开会', { startTime: '09:00', date: '2026-10-21' }],
  ]);
});

test('时刻：多久以后从现在起算，可跨天', () => {
  verify([
    ['2小时后开会', { date: '2026-10-21', startTime: '12:00', title: '开会' }],
    ['半小时后取快递', { date: '2026-10-21', startTime: '10:30', title: '取快递' }],
    ['20分钟后出门', { startTime: '10:20' }],
    ['1小时半后开会', { startTime: '11:30' }],
    ['5小时后开会', { date: '2027-01-01', startTime: '01:30' }, { today: '2026-12-31', clock: '20:30' }],
  ]);
});

test('类型：作业、考试、实验与要做的事', () => {
  verify([
    ['交费', { kind: 'homework' }],
    ['大物实验报告', { kind: 'homework' }],
    ['考四级', { kind: 'exam' }],
    ['线代随堂测', { kind: 'exam' }],
    ['做实验', { kind: 'lab' }],
    ['物理实验课', { kind: 'lab' }],
    ['去实验室', { kind: null }],
    ['复习期末考试', { kind: 'todo' }],
    ['准备周五的英语考试', { kind: 'todo', date: '2026-10-23' }],
    ['英语四级报名', { kind: 'todo' }],
    ['去交通银行办卡', { kind: null }],
    ['交换生讲座', { kind: null }],
    ['开班会', { kind: null }],
  ]);
});

test('课程：全名与简称，对得上多门时不关联', () => {
  verify([
    ['大学物理作业', { courseId: '大学物理' }],
    ['大学物理实验报告', { courseId: '大学物理实验' }],
    ['计网实验报告', { courseId: '计算机网络' }],
    ['马原论文', { courseId: '马克思主义基本原理' }],
    ['大英作业', { courseId: '大学英语' }],
    ['概率论作业', { courseId: '概率论与数理统计' }],
    ['C语言作业', { courseId: 'C语言程序设计' }],
    ['大物作业', { courseId: null }],
    ['交高数和线代作业', { courseId: null }],
    ['高中同学聚会', { courseId: null }],
    ['大学生活动中心集合', { courseId: null }],
    ['大物作业', { courseId: 'p' }, { courses: [{ id: 'p', name: '大学物理' }] }],
    ['高等数学作业', { courseId: null }, { courses: [{ id: 'a', name: '高等数学(上)' }, { id: 'b', name: '高等数学(下)' }] }],
    ['高数作业', { courseId: null }, { courses: [] }],
  ]);
});

test('地点与提醒', () => {
  verify([
    ['周五考试 地点：三教205', { location: '三教205', title: '考试' }],
    ['周五高数考试，教室：教一101', { location: '教一101', title: '高数考试' }],
    ['周五考试 考场:A101', { location: 'A101' }],
    ['提前一天提醒我周五交高数', { advance: 1440, date: '2026-10-23', title: '交高数' }],
    ['明天8点考C语言，提前半小时提醒', { advance: 30, startTime: '08:00', title: '考C语言' }],
    ['周五交作业 提前两小时提醒', { advance: 120, date: '2026-10-23' }],
    ['提前一周提醒 12月19日六级考试', { advance: 10080, date: '2026-12-19' }],
    ['提前2周提醒考试', { advance: null }],
  ]);
});

test('标题：去掉连接词与标点，全被取走时用原句', () => {
  verify([
    ['记得明天交作业', { title: '交作业' }],
    ['提醒我明天三点交作业', { title: '交作业' }],
    ['别忘了明天交作业', { title: '交作业' }],
    ['我要在周五之前交论文', { title: '交论文' }],
    ['于12月1日前提交', { title: '提交' }],
    ['周五截止：高数作业', { title: '高数作业' }],
    ['作业，周五，交', { title: '作业，交' }],
    ['周五下午三点', { title: '周五下午三点', date: '2026-10-23', startTime: '15:00' }],
    ['  明天   交 PPT  ', { title: '交 PPT' }],
    ['', { title: '', kind: null, date: null, startTime: null }],
  ]);
});

test('普通文字不当成日期或时刻', () => {
  verify([
    '买一点水果', '有一点难', '早点睡', '晚点交', '差一点忘了交', '快一点交作业', '提三点建议', '讲三点：预习、听课、复习',
    '重点复习', '考点整理', '景点打卡', '1/2章习题', '第1/2章习题', '做P12/13题', '13/25聚会', '写周日记', '周记',
    '一号楼取快递', '去3号楼交作业', '2号线集合', '过生日', '下午茶', '晚饭后跑步', '早操', '晚自习', '读第3章',
    '完成30道题', '背50个单词', '做第2节作业', '第3节内容复习', '12306抢票', '10分钟演讲', '跑3公里',
  ].map(plain));
  verify([
    ['明天晚会彩排', { date: '2026-10-22', startTime: null, title: '晚会彩排' }],
    ['明天早读默写', { date: '2026-10-22', startTime: null, title: '早读默写' }],
    ['今天晚饭前交作业', { date: '2026-10-21', startTime: null }],
    ['周日记账', { date: '2026-10-25', title: '记账' }],
  ]);
});

// 以下各条对应一处识别错误

test('整点后面的汉字或数字不当成分钟', () => {
  verify([
    ['周五下午3点一起交作业', { startTime: '15:00', title: '一起交作业' }],
    ['12月25日下午2点到4点四级考试', { startTime: '14:00', endTime: '16:00', title: '四级考试' }],
    ['下午3点二食堂见', { startTime: '15:00', title: '二食堂见' }],
    ['晚上7点30人聚餐', { startTime: '19:00', title: '30人聚餐' }],
  ]);
});

test('晚上 0 点、1 点不当成中午', () => {
  for (const text of ['今晚1点看球', '今晚0点抢票']) {
    const { startTime } = parseQuickAdd(text, CONTEXT);
    assert.ok(startTime === null || startTime < '02:00' || startTime === '23:59', `「${text}」 ${startTime}`);
  }
});

test('「下午2-4点」是区间', () => {
  verify([
    ['下午2-4点组会', { startTime: '14:00', endTime: '16:00', title: '组会' }],
    ['14-16点组会', { startTime: '14:00', endTime: '16:00', title: '组会' }],
  ]);
});

test('「一个半小时后」是 90 分钟', () => {
  verify([
    ['一个半小时后开会', { startTime: '11:30', title: '开会' }],
    ['两个半小时后考试', { startTime: '12:30', title: '考试' }],
  ]);
});

test('过去的日期不当成以后的', () => {
  for (const text of ['上周五的作业补交', '上个月5号的账单', '去年12月25日的照片']) {
    const { date } = parseQuickAdd(text, CONTEXT);
    assert.ok(date === null || date < CONTEXT.today, `「${text}」 ${date}`);
  }
});

test('明年、下个月写在日期前面时按写明的年月', () => {
  verify([
    ['明年12月25日聚会', { date: '2027-12-25', title: '聚会' }],
    ['下个月25号考试', { date: '2026-11-25', title: '考试' }],
  ]);
});

test('12 月底、下月底不当成本月底', () => {
  for (const [text, end] of [['12月底交论文', '2026-12-31'], ['下月底交论文', '2026-11-30']] as const) {
    const { date } = parseQuickAdd(text, CONTEXT);
    assert.ok(date === null || date === end, `「${text}」 ${date}`);
  }
});

test('不存在的月日不退成几号', () => {
  verify([['2月30日聚会', { date: null, title: '2月30日聚会' }]]);
});

test('冒号写法的 1–6 点也按下午', () => {
  verify([
    ['3:30开会', { date: '2026-10-21', startTime: '15:30' }],
    ['1:30-3:30物理实验', { date: '2026-10-21', startTime: '13:30', endTime: '15:30' }],
  ]);
});

test('全角数字与冒号同半角', () => {
  verify([
    ['下午３点开会', { startTime: '15:00', title: '开会' }],
    ['周五１５：００开会', { startTime: '15:00', title: '开会' }],
  ]);
});

test('「第三四节」是两节', () => {
  verify([['周五第三四节考试', { periodStart: 3, periodEnd: 4, startTime: '10:00', endTime: '11:40' }]]);
});

test('句首的「一点」与「早一点」不是一点钟', () => {
  verify(['一点也不难', '一点点作业', '早一点出门', '晚一点交作业'].map(plain));
});

test('数量与小节号不当成节次', () => {
  verify(['还有三节课没上', '补两节课', '预习1.2节', '第2节课后题'].map(plain));
});

test('编号与名称里的「号」「日」不当成日期', () => {
  verify(['5号会议室开会', '买2号电池', '8号公寓取件', '玩明日方舟', '刷今日头条', '一日三餐打卡'].map(plain));
});

test('分数不当成日期', () => {
  verify(['完成2/3', '做完1/2的作业', '看2/3集'].map(plain));
});

test('不相干的文字不关联课程', () => {
  verify([
    ['大学语文作业', { courseId: null }],
    ['基本完成', { courseId: null }],
    ['政策文件', { courseId: null }],
  ]);
});

test('社交、外交不是作业', () => {
  verify([
    ['社交活动', { kind: null }],
    ['外交讲座', { kind: null }],
  ]);
});

test('邮箱不当成地点', () => {
  verify([['邮件发到 abc@qq.com', { location: null, title: '邮件发到 abc@qq.com' }]]);
});

test('标题不残留半个词', () => {
  verify([
    ['周六早起', { title: '早起' }],
    ['下午第5-6节做实验', { title: '做实验', startTime: '14:00' }],
    ['从下午3点到5点讲座', { title: '讲座' }],
  ]);
});
