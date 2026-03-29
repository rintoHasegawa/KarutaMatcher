/**
 * Supabase データベースの型定義
 * supabase gen types で生成した型に置き換える予定
 */
export type Database = {
  public: {
    Tables: {
      organizations: {
        Row: {
          id: string;
          name: string;
          grade_template_id: string | null;
        };
        Insert: {
          id?: string;
          name: string;
          grade_template_id?: string | null;
        };
        Update: {
          id?: string;
          name?: string;
          grade_template_id?: string | null;
        };
      };
      grade_templates: {
        Row: {
          id: string;
          name: string;
          org_id: string | null;
        };
        Insert: {
          id?: string;
          name: string;
          org_id?: string | null;
        };
        Update: {
          id?: string;
          name?: string;
          org_id?: string | null;
        };
      };
      grade_options: {
        Row: {
          id: string;
          template_id: string;
          label: string;
          sort_order: number;
        };
        Insert: {
          id?: string;
          template_id: string;
          label: string;
          sort_order?: number;
        };
        Update: {
          id?: string;
          template_id?: string;
          label?: string;
          sort_order?: number;
        };
      };
      players: {
        Row: {
          id: string;
          org_id: string;
          name: string;
          grade_option_id: string | null;
          rank: string;
          is_guest: boolean;
          guest_org_name: string | null;
          deleted_at: string | null;
        };
        Insert: {
          id?: string;
          org_id: string;
          name: string;
          grade_option_id?: string | null;
          rank?: string;
          is_guest?: boolean;
          guest_org_name?: string | null;
          deleted_at?: string | null;
        };
        Update: {
          id?: string;
          org_id?: string;
          name?: string;
          grade_option_id?: string | null;
          rank?: string;
          is_guest?: boolean;
          guest_org_name?: string | null;
          deleted_at?: string | null;
        };
      };
      matches: {
        Row: {
          id: string;
          org_id: string;
          date: string;
          match_no: number;
          player1_id: string;
          player2_id: string;
          winner_id: string | null;
          card_diff: number | null;
          note: string;
        };
        Insert: {
          id?: string;
          org_id: string;
          date: string;
          match_no: number;
          player1_id: string;
          player2_id: string;
          winner_id?: string | null;
          card_diff?: number | null;
          note?: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          date?: string;
          match_no?: number;
          player1_id?: string;
          player2_id?: string;
          winner_id?: string | null;
          card_diff?: number | null;
          note?: string;
        };
      };
    };
  };
};
