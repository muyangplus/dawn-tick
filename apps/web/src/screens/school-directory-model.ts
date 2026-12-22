// 选校界面的筛选、截断与按省份分组。依赖学校目录，只由 `components/school-picker.tsx` 引用。
import { SCHOOL_TAGS, listProvinces, type School } from '@dawn-tick/core/schools';
import { schoolCopy } from '../copy/timetable-school.ts';

// —— 筛选 ——

/** 没有省份的学校归到这一组（目录里目前有 2 所） */
export const OTHER_PROVINCE = schoolCopy.otherProvince;

/** 筛选行上固定露出的常用标签（顺序即展示顺序）；缺了就用最高频的标签补齐。 */
export const PREFERRED_SCHOOL_TAGS: readonly string[] = ['985', '211', '双一流'];

/** 筛选行一次露出几个标签，其余折叠进「更多标签」。 */
export const PRIMARY_TAG_COUNT = 3;

/** 结果区一次最多渲染多少行：2659 所全渲染没必要，其余靠关键词与筛选收敛。 */
export const SCHOOL_RENDER_LIMIT = 120;

/** 筛选行上固定露出的常用标签：先取 `PREFERRED_SCHOOL_TAGS`，不足 `PRIMARY_TAG_COUNT` 时按码元序补齐。 */
export function primarySchoolTags(tags: readonly string[] = SCHOOL_TAGS): string[] {
  const available = new Set(tags);
  const preferred = PREFERRED_SCHOOL_TAGS.filter((tag) => available.has(tag));
  if (preferred.length >= PRIMARY_TAG_COUNT) return preferred.slice(0, PRIMARY_TAG_COUNT);
  const rest = [...tags].filter((tag) => !preferred.includes(tag)).sort();
  return [...preferred, ...rest].slice(0, PRIMARY_TAG_COUNT);
}

/** 折叠进「更多标签」的其余标签。 */
export function extraSchoolTags(tags: readonly string[] = SCHOOL_TAGS): string[] {
  const primary = new Set(primarySchoolTags(tags));
  return [...tags].filter((tag) => !primary.has(tag)).sort();
}

/** 只取前 `limit` 所（默认 `SCHOOL_RENDER_LIMIT`），用于渲染。 */
export function limitSchools(schools: readonly School[], limit: number = SCHOOL_RENDER_LIMIT): School[] {
  return schools.length <= limit ? [...schools] : schools.slice(0, limit);
}

/** 地区下拉的选项：全部省级行政区（与 `listProvinces()` 同序）。 */
export function provinceOptions(): string[] {
  return listProvinces();
}

/** 一所学校的分组名：没有省份归「其他」。 */
export function provinceOf(school: School): string {
  const province = school.province?.trim();
  return province === undefined || province === '' ? OTHER_PROVINCE : province;
}

/** 一个省份分组。 */
export interface SchoolGroup {
  province: string;
  schools: School[];
}

/** 按省份分组：已知省份按 `listProvinces()` 顺序，未知省份在其后，`其他` 最后；组内保持传入顺序。 */
export function groupSchoolsByProvince(
  schools: readonly School[],
  provinces: readonly string[] = listProvinces(),
): SchoolGroup[] {
  const order = new Map<string, number>();
  provinces.forEach((province, index) => order.set(province, index));

  const buckets = new Map<string, School[]>();
  for (const school of schools) {
    const key = provinceOf(school);
    const bucket = buckets.get(key);
    if (bucket === undefined) buckets.set(key, [school]);
    else bucket.push(school);
  }

  const rank = (province: string): number => {
    if (province === OTHER_PROVINCE) return 3;
    return order.has(province) ? 0 : 2;
  };

  return [...buckets.entries()]
    .map(([province, list]) => ({ province, schools: list }))
    .sort(
      (left, right) =>
        rank(left.province) - rank(right.province) ||
        (order.get(left.province) ?? 0) - (order.get(right.province) ?? 0) ||
        left.province.localeCompare(right.province),
    );
}
