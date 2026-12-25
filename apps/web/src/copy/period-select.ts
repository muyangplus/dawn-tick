/** 起止节次下拉框，调课、加课与实验共用。 */
export const periodCopy = {
  period: (no: number) => `第 ${no} 节`,
  periodWithTime: (no: number, time: string) => `第 ${no} 节 ${time}`,
} as const;
