import DefaultModel, { isMySqlTinyIntTrue } from './core/DefaultModel.js';

export const ALLOWED_REPORT_CATEGORIES = ['adult', 'gambling', 'social_trigger', 'other'] as const;
export type ReportCategory = (typeof ALLOWED_REPORT_CATEGORIES)[number];
export type ReportStatus = 'pending' | 'approved' | 'rejected';

export class BlocklistReport extends DefaultModel {
  static override get tableName(): string {
    return 'blocklist_reports';
  }

  static override get idColumn(): string {
    return 'id';
  }

  id!: string;
  domain_normalized!: string;
  category!: ReportCategory;
  report_count!: number;
  status!: ReportStatus;
  is_published!: number | boolean;
  first_reported_at?: string;
  last_reported_at?: string;

  get isPublished(): boolean {
    return isMySqlTinyIntTrue(this.is_published);
  }
}

export default BlocklistReport;
