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
          sort_order: string[];
        };
        Insert: {
          id?: string;
          name: string;
          grade_template_id?: string | null;
          sort_order?: string[];
        };
        Update: {
          id?: string;
          name?: string;
          grade_template_id?: string | null;
          sort_order?: string[];
        };
        Relationships: [
          {
            foreignKeyName: 'organizations_grade_template_id_fkey';
            columns: ['grade_template_id'];
            isOneToOne: false;
            referencedRelation: 'grade_templates';
            referencedColumns: ['id'];
          },
        ];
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
        Relationships: [
          {
            foreignKeyName: 'grade_templates_org_id_fkey';
            columns: ['org_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
        ];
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
        Relationships: [
          {
            foreignKeyName: 'grade_options_template_id_fkey';
            columns: ['template_id'];
            isOneToOne: false;
            referencedRelation: 'grade_templates';
            referencedColumns: ['id'];
          },
        ];
      };
      players: {
        Row: {
          id: string;
          org_id: string;
          name: string;
          name_kana: string;
          grade_option_id: string | null;
          rank: string;
          is_guest: boolean;
          is_active: boolean;
          guest_org_name: string | null;
          deleted_at: string | null;
        };
        Insert: {
          id?: string;
          org_id: string;
          name: string;
          name_kana?: string;
          grade_option_id?: string | null;
          rank?: string;
          is_guest?: boolean;
          is_active?: boolean;
          guest_org_name?: string | null;
          deleted_at?: string | null;
        };
        Update: {
          id?: string;
          org_id?: string;
          name?: string;
          name_kana?: string;
          grade_option_id?: string | null;
          rank?: string;
          is_guest?: boolean;
          is_active?: boolean;
          guest_org_name?: string | null;
          deleted_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'players_org_id_fkey';
            columns: ['org_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'players_grade_option_id_fkey';
            columns: ['grade_option_id'];
            isOneToOne: false;
            referencedRelation: 'grade_options';
            referencedColumns: ['id'];
          },
        ];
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
          player1_rank: string;
          player2_rank: string;
          note: string;
          is_locked: boolean;
        };
        Insert: {
          id?: string;
          org_id: string;
          date: string;
          match_no: number;
          player1_id: string;
          player2_id: string;
          player1_rank: string;
          player2_rank: string;
          winner_id?: string | null;
          card_diff?: number | null;
          note?: string;
          is_locked?: boolean;
        };
        Update: {
          id?: string;
          org_id?: string;
          date?: string;
          match_no?: number;
          player1_id?: string;
          player2_id?: string;
          player1_rank?: string;
          player2_rank?: string;
          winner_id?: string | null;
          card_diff?: number | null;
          note?: string;
          is_locked?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: 'matches_org_id_fkey';
            columns: ['org_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'matches_player1_id_fkey';
            columns: ['player1_id'];
            isOneToOne: false;
            referencedRelation: 'players';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'matches_player2_id_fkey';
            columns: ['player2_id'];
            isOneToOne: false;
            referencedRelation: 'players';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'matches_winner_id_fkey';
            columns: ['winner_id'];
            isOneToOne: false;
            referencedRelation: 'players';
            referencedColumns: ['id'];
          },
        ];
      };
      match_rests: {
        Row: {
          id: string;
          org_id: string;
          date: string;
          match_no: number;
          player_id: string;
        };
        Insert: {
          id?: string;
          org_id: string;
          date: string;
          match_no: number;
          player_id: string;
        };
        Update: {
          id?: string;
          org_id?: string;
          date?: string;
          match_no?: number;
          player_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'match_rests_org_id_fkey';
            columns: ['org_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'match_rests_player_id_fkey';
            columns: ['player_id'];
            isOneToOne: false;
            referencedRelation: 'players';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
