import DefaultModel, { isMySqlTinyIntTrue } from './core/DefaultModel.js';

export class BlocklistRelease extends DefaultModel {
  static override get tableName(): string {
    return 'blocklist_releases';
  }

  static override get idColumn(): string {
    return 'id';
  }

  id!: number;
  version!: string;
  sha256_hex!: string;
  domain_count!: number;
  gzip_bytes!: number;
  is_active!: number | boolean;
  created_at?: string;

  get isActive(): boolean {
    return isMySqlTinyIntTrue(this.is_active);
  }
}

export default BlocklistRelease;
