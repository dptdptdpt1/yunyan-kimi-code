export interface HubPluginItem {
  id: string;
  name: string;
  display_name?: string;
  icon_url?: string;
  description?: string;
  categories?: string[];
  keywords?: string[];
  version?: string;
  scope?: string;
  status?: string;
}

export interface HubSkillItem {
  id: string;
  name: string;
  display_name?: string;
  icon_url?: string;
  description?: string;
  categories?: string[];
  latest_version?: string;
  scope?: string;
  status?: string;
}
