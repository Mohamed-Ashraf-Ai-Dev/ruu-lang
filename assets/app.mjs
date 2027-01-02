// Compiled from Ruu by the ruu js backend.
import * as R from './ruu-runtime.mjs';

R.setStructFields({"StdError":["code","message"],"JsonArray":["items"],"JsonObject":["keys","vals"],"Map":["keys","values"],"StrMap":["keys","values"],"StrSet":["items"],"pixelsink::NullSink":["w","h"],"web::Node":["h"],"web::Event":["kind"],"web::Listener":["id"],"web::Timer":["id"],"web::Request":["method","url","headers","body","opts"],"web::Response":["status","ok","status_text","url","body","headers_json"],"web::Socket":["h"],"web::Storage":["kind"],"web::Db":["h"],"web::Route":["path","names","values","query"],"web::Router":["patterns","handlers","missing","hash_mode"],"web::File":["h"],"web::Audio":["h"],"web::Observer":["id"],"canvas::Sink":["c","w","h","x0","y0","x1","y1"],"canvas::BufferSink":["c","w","h","x0","y0","x1","y1","r","simple","inner","buf","dx0","dy0","dx1","dy1"],"Item":["name","cents","bought"]});
R.setStructFieldTypes({"StdError":["string","string"],"JsonArray":["Vec<JsonValue>"],"JsonObject":["Vec<string>","Vec<JsonValue>"],"Map":["Vec<string>","Vec<int64>"],"StrMap":["Vec<string>","Vec<string>"],"StrSet":["Vec<string>"],"pixelsink::NullSink":["int32","int32"],"web::Node":["int32"],"web::Event":["string"],"web::Listener":["int32"],"web::Timer":["int32"],"web::Request":["string","string","string","string","string"],"web::Response":["int32","bool","string","string","string","string"],"web::Socket":["int32"],"web::Storage":["int32"],"web::Db":["int32"],"web::Route":["string","Vec<string>","Vec<string>","string"],"web::Router":["Vec<string>","Vec<FnType>","FnType","bool"],"web::File":["int32"],"web::Audio":["int32"],"web::Observer":["int32"],"canvas::Sink":["int32","int32","int32","int32","int32","int32","int32"],"canvas::BufferSink":["int32","int32","int32","int32","int32","int32","int32","float64","bool","canvas::Sink","int32","int32","int32","int32","int32"],"Item":["string","int64","bool"]});
R.setCaps([]);
R.setNetAllow([]);

R.setFsRoot(undefined);

let $g_canvas__simple_sink_seen,$g_canvas__simple_sink_seen_ready=false;
let $g_canvas__SINK_C,$g_canvas__SINK_C_ready=false;
let $g_canvas__SINK_BUF,$g_canvas__SINK_BUF_ready=false;
let $g_canvas__SINK_W,$g_canvas__SINK_W_ready=false;
let $g_canvas__SINK_H,$g_canvas__SINK_H_ready=false;
let $g_canvas__SINK_R,$g_canvas__SINK_R_ready=false;
let $g_canvas__sink_allocs_seen,$g_canvas__sink_allocs_seen_ready=false;
let $g_W,$g_W_ready=false;
let $g_H,$g_H_ready=false;
let $g_BAR_Y,$g_BAR_Y_ready=false;
let $g_FIELD_Y,$g_FIELD_Y_ready=false;
let $g_g_items,$g_g_items_ready=false;
let $g_g_scroll,$g_g_scroll_ready=false;
let $g_g_cv,$g_g_cv_ready=false;
let $g_g_input,$g_g_input_ready=false;
let $g_g_down,$g_g_down_ready=false;
let $g_g_down_y,$g_g_down_y_ready=false;
let $g_g_down_scroll,$g_g_down_scroll_ready=false;
let $g_g_moved,$g_g_moved_ready=false;
let $g_g_down_x,$g_g_down_x_ready=false;
let $g_g_open,$g_g_open_ready=false;
let $g_g_drag_row,$g_g_drag_row_ready=false;
let $g_g_dx,$g_g_dx_ready=false;
const $w1 = { line: 51, col: 14, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w2 = { line: 51, col: 21, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w3 = { line: 51, col: 34, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w4 = { line: 51, col: 41, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w5 = { line: 51, col: 28, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w6 = { line: 51, col: 54, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w7 = { line: 51, col: 61, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w8 = { line: 51, col: 48, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w9 = { line: 51, col: 72, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w10 = { line: 51, col: 67, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w11 = { line: 50, col: 1, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w12 = { line: 54, col: 46, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w13 = { line: 54, col: 1, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w14 = { line: 66, col: 1, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w15 = { line: 93, col: 1, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w16 = { line: 99, col: 1, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w17 = { line: 169, col: 11, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w18 = { line: 169, col: 34, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w19 = { line: 171, col: 13, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w20 = { line: 171, col: 17, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w21 = { line: 171, col: 22, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w22 = { line: 168, col: 1, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w23 = { line: 175, col: 12, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w24 = { line: 174, col: 1, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w25 = { line: 17, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w26 = { line: 18, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w27 = { line: 19, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w28 = { line: 20, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w29 = { line: 21, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w30 = { line: 22, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w31 = { line: 23, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w32 = { line: 24, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w33 = { line: 25, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w34 = { line: 26, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w35 = { line: 27, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w36 = { line: 28, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w37 = { line: 29, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w38 = { line: 30, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w39 = { line: 31, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w40 = { line: 32, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w41 = { line: 33, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w42 = { line: 34, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w43 = { line: 35, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w44 = { line: 36, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w45 = { line: 37, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w46 = { line: 38, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w47 = { line: 39, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w48 = { line: 40, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w49 = { line: 41, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w50 = { line: 42, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w51 = { line: 43, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w52 = { line: 44, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w53 = { line: 45, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w54 = { line: 46, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w55 = { line: 47, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w56 = { line: 48, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w57 = { line: 49, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w58 = { line: 50, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w59 = { line: 51, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w60 = { line: 52, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w61 = { line: 53, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w62 = { line: 54, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w63 = { line: 55, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w64 = { line: 56, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w65 = { line: 57, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w66 = { line: 58, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w67 = { line: 59, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w68 = { line: 60, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w69 = { line: 61, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w70 = { line: 62, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w71 = { line: 63, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w72 = { line: 64, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w73 = { line: 65, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w74 = { line: 66, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w75 = { line: 67, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w76 = { line: 68, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w77 = { line: 69, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w78 = { line: 70, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w79 = { line: 71, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w80 = { line: 72, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w81 = { line: 73, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w82 = { line: 74, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w83 = { line: 75, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w84 = { line: 76, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w85 = { line: 77, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w86 = { line: 78, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w87 = { line: 79, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w88 = { line: 80, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w89 = { line: 81, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w90 = { line: 82, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w91 = { line: 83, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w92 = { line: 84, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w93 = { line: 85, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w94 = { line: 86, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w95 = { line: 87, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w96 = { line: 88, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w97 = { line: 89, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w98 = { line: 90, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w99 = { line: 91, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w100 = { line: 92, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w101 = { line: 93, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w102 = { line: 94, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w103 = { line: 95, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w104 = { line: 96, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w105 = { line: 97, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w106 = { line: 98, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w107 = { line: 99, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w108 = { line: 100, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w109 = { line: 101, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w110 = { line: 102, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w111 = { line: 103, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w112 = { line: 104, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w113 = { line: 105, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w114 = { line: 106, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w115 = { line: 107, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w116 = { line: 108, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w117 = { line: 109, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w118 = { line: 110, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w119 = { line: 111, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w120 = { line: 112, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w121 = { line: 113, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w122 = { line: 114, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w123 = { line: 115, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w124 = { line: 116, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w125 = { line: 117, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w126 = { line: 118, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w127 = { line: 119, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w128 = { line: 120, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w129 = { line: 121, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w130 = { line: 122, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w131 = { line: 123, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w132 = { line: 124, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w133 = { line: 125, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w134 = { line: 126, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w135 = { line: 127, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w136 = { line: 128, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w137 = { line: 129, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w138 = { line: 130, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w139 = { line: 131, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w140 = { line: 132, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w141 = { line: 133, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w142 = { line: 134, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w143 = { line: 135, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w144 = { line: 136, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w145 = { line: 137, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w146 = { line: 138, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w147 = { line: 139, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w148 = { line: 140, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w149 = { line: 141, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w150 = { line: 142, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w151 = { line: 143, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w152 = { line: 144, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w153 = { line: 145, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w154 = { line: 146, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w155 = { line: 147, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w156 = { line: 148, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w157 = { line: 149, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w158 = { line: 150, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w159 = { line: 151, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w160 = { line: 152, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w161 = { line: 153, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w162 = { line: 154, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w163 = { line: 155, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w164 = { line: 156, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w165 = { line: 157, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w166 = { line: 158, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w167 = { line: 159, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w168 = { line: 167, col: 9, file: "../../../../compiler/stdruu/web.ruu" };
const $w169 = { line: 167, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w170 = { line: 166, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w171 = { line: 174, col: 36, file: "../../../../compiler/stdruu/web.ruu" };
const $w172 = { line: 174, col: 9, file: "../../../../compiler/stdruu/web.ruu" };
const $w173 = { line: 174, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w174 = { line: 173, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w175 = { line: 181, col: 9, file: "../../../../compiler/stdruu/web.ruu" };
const $w176 = { line: 182, col: 24, file: "../../../../compiler/stdruu/web.ruu" };
const $w177 = { line: 182, col: 18, file: "../../../../compiler/stdruu/web.ruu" };
const $w178 = { line: 181, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w179 = { line: 180, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w180 = { line: 188, col: 9, file: "../../../../compiler/stdruu/web.ruu" };
const $w181 = { line: 189, col: 33, file: "../../../../compiler/stdruu/web.ruu" };
const $w182 = { line: 188, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w183 = { line: 187, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w184 = { line: 195, col: 9, file: "../../../../compiler/stdruu/web.ruu" };
const $w185 = { line: 195, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w186 = { line: 194, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w187 = { line: 203, col: 11, file: "../../../../compiler/stdruu/web.ruu" };
const $w188 = { line: 204, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w189 = { line: 205, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w190 = { line: 206, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w191 = { line: 207, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w192 = { line: 202, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w193 = { line: 211, col: 49, file: "../../../../compiler/stdruu/web.ruu" };
const $w194 = { line: 211, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w195 = { line: 212, col: 49, file: "../../../../compiler/stdruu/web.ruu" };
const $w196 = { line: 212, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w197 = { line: 217, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w198 = { line: 224, col: 6, file: "../../../../compiler/stdruu/web.ruu" };
const $w199 = { line: 225, col: 15, file: "../../../../compiler/stdruu/web.ruu" };
const $w200 = { line: 222, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w201 = { line: 230, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w202 = { line: 231, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w203 = { line: 232, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w204 = { line: 233, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w205 = { line: 234, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w206 = { line: 237, col: 54, file: "../../../../compiler/stdruu/web.ruu" };
const $w207 = { line: 237, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w208 = { line: 238, col: 62, file: "../../../../compiler/stdruu/web.ruu" };
const $w209 = { line: 238, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w210 = { line: 239, col: 53, file: "../../../../compiler/stdruu/web.ruu" };
const $w211 = { line: 239, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w212 = { line: 240, col: 55, file: "../../../../compiler/stdruu/web.ruu" };
const $w213 = { line: 240, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w214 = { line: 242, col: 70, file: "../../../../compiler/stdruu/web.ruu" };
const $w215 = { line: 242, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w216 = { line: 243, col: 56, file: "../../../../compiler/stdruu/web.ruu" };
const $w217 = { line: 243, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w218 = { line: 355, col: 9, file: "../../../../compiler/stdruu/web.ruu" };
const $w219 = { line: 361, col: 35, file: "../../../../compiler/stdruu/web.ruu" };
const $w220 = { line: 361, col: 15, file: "../../../../compiler/stdruu/web.ruu" };
const $w221 = { line: 362, col: 55, file: "../../../../compiler/stdruu/web.ruu" };
const $w222 = { line: 365, col: 11, file: "../../../../compiler/stdruu/web.ruu" };
const $w223 = { line: 353, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w224 = { line: 451, col: 33, file: "../../../../compiler/stdruu/web.ruu" };
const $w225 = { line: 451, col: 47, file: "../../../../compiler/stdruu/web.ruu" };
const $w226 = { line: 451, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w227 = { line: 450, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w228 = { line: 457, col: 33, file: "../../../../compiler/stdruu/web.ruu" };
const $w229 = { line: 457, col: 49, file: "../../../../compiler/stdruu/web.ruu" };
const $w230 = { line: 457, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w231 = { line: 456, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w232 = { line: 463, col: 50, file: "../../../../compiler/stdruu/web.ruu" };
const $w233 = { line: 463, col: 74, file: "../../../../compiler/stdruu/web.ruu" };
const $w234 = { line: 463, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w235 = { line: 462, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w236 = { line: 467, col: 71, file: "../../../../compiler/stdruu/web.ruu" };
const $w237 = { line: 467, col: 57, file: "../../../../compiler/stdruu/web.ruu" };
const $w238 = { line: 467, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w239 = { line: 483, col: 72, file: "../../../../compiler/stdruu/web.ruu" };
const $w240 = { line: 483, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w241 = { line: 484, col: 73, file: "../../../../compiler/stdruu/web.ruu" };
const $w242 = { line: 484, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w243 = { line: 487, col: 30, file: "../../../../compiler/stdruu/web.ruu" };
const $w244 = { line: 487, col: 22, file: "../../../../compiler/stdruu/web.ruu" };
const $w245 = { line: 486, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w246 = { line: 490, col: 34, file: "../../../../compiler/stdruu/web.ruu" };
const $w247 = { line: 490, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w248 = { line: 491, col: 39, file: "../../../../compiler/stdruu/web.ruu" };
const $w249 = { line: 491, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w250 = { line: 511, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w251 = { line: 514, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w252 = { line: 515, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w253 = { line: 517, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w254 = { line: 594, col: 60, file: "../../../../compiler/stdruu/web.ruu" };
const $w255 = { line: 594, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w256 = { line: 595, col: 84, file: "../../../../compiler/stdruu/web.ruu" };
const $w257 = { line: 595, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w258 = { line: 612, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w259 = { line: 613, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w260 = { line: 634, col: 37, file: "../../../../compiler/stdruu/web.ruu" };
const $w261 = { line: 634, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w262 = { line: 636, col: 32, file: "../../../../compiler/stdruu/web.ruu" };
const $w263 = { line: 636, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w264 = { line: 645, col: 8, file: "../../../../compiler/stdruu/web.ruu" };
const $w265 = { line: 646, col: 15, file: "../../../../compiler/stdruu/web.ruu" };
const $w266 = { line: 646, col: 32, file: "../../../../compiler/stdruu/web.ruu" };
const $w267 = { line: 647, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w268 = { line: 648, col: 12, file: "../../../../compiler/stdruu/web.ruu" };
const $w269 = { line: 650, col: 15, file: "../../../../compiler/stdruu/web.ruu" };
const $w270 = { line: 651, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w271 = { line: 643, col: 29, file: "../../../../compiler/stdruu/web.ruu" };
const $w272 = { line: 643, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w273 = { line: 642, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w274 = { line: 660, col: 8, file: "../../../../compiler/stdruu/web.ruu" };
const $w275 = { line: 661, col: 19, file: "../../../../compiler/stdruu/web.ruu" };
const $w276 = { line: 662, col: 15, file: "../../../../compiler/stdruu/web.ruu" };
const $w277 = { line: 663, col: 15, file: "../../../../compiler/stdruu/web.ruu" };
const $w278 = { line: 663, col: 32, file: "../../../../compiler/stdruu/web.ruu" };
const $w279 = { line: 664, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w280 = { line: 666, col: 47, file: "../../../../compiler/stdruu/web.ruu" };
const $w281 = { line: 666, col: 83, file: "../../../../compiler/stdruu/web.ruu" };
const $w282 = { line: 667, col: 36, file: "../../../../compiler/stdruu/web.ruu" };
const $w283 = { line: 668, col: 19, file: "../../../../compiler/stdruu/web.ruu" };
const $w284 = { line: 670, col: 15, file: "../../../../compiler/stdruu/web.ruu" };
const $w285 = { line: 671, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w286 = { line: 658, col: 33, file: "../../../../compiler/stdruu/web.ruu" };
const $w287 = { line: 658, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w288 = { line: 657, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w289 = { line: 735, col: 33, file: "../../../../compiler/stdruu/web.ruu" };
const $w290 = { line: 735, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w291 = { line: 736, col: 36, file: "../../../../compiler/stdruu/web.ruu" };
const $w292 = { line: 736, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w293 = { line: 737, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w294 = { line: 737, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w295 = { line: 738, col: 36, file: "../../../../compiler/stdruu/web.ruu" };
const $w296 = { line: 738, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w297 = { line: 739, col: 34, file: "../../../../compiler/stdruu/web.ruu" };
const $w298 = { line: 739, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w299 = { line: 740, col: 43, file: "../../../../compiler/stdruu/web.ruu" };
const $w300 = { line: 740, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w301 = { line: 741, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w302 = { line: 741, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w303 = { line: 742, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w304 = { line: 742, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w305 = { line: 746, col: 47, file: "../../../../compiler/stdruu/web.ruu" };
const $w306 = { line: 746, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w307 = { line: 747, col: 50, file: "../../../../compiler/stdruu/web.ruu" };
const $w308 = { line: 747, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w309 = { line: 748, col: 17, file: "../../../../compiler/stdruu/web.ruu" };
const $w310 = { line: 748, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w311 = { line: 749, col: 20, file: "../../../../compiler/stdruu/web.ruu" };
const $w312 = { line: 749, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w313 = { line: 750, col: 31, file: "../../../../compiler/stdruu/web.ruu" };
const $w314 = { line: 750, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w315 = { line: 751, col: 43, file: "../../../../compiler/stdruu/web.ruu" };
const $w316 = { line: 751, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w317 = { line: 753, col: 35, file: "../../../../compiler/stdruu/web.ruu" };
const $w318 = { line: 753, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w319 = { line: 754, col: 19, file: "../../../../compiler/stdruu/web.ruu" };
const $w320 = { line: 754, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w321 = { line: 760, col: 6, file: "../../../../compiler/stdruu/web.ruu" };
const $w322 = { line: 760, col: 50, file: "../../../../compiler/stdruu/web.ruu" };
const $w323 = { line: 761, col: 6, file: "../../../../compiler/stdruu/web.ruu" };
const $w324 = { line: 762, col: 15, file: "../../../../compiler/stdruu/web.ruu" };
const $w325 = { line: 763, col: 8, file: "../../../../compiler/stdruu/web.ruu" };
const $w326 = { line: 764, col: 11, file: "../../../../compiler/stdruu/web.ruu" };
const $w327 = { line: 767, col: 29, file: "../../../../compiler/stdruu/web.ruu" };
const $w328 = { line: 767, col: 34, file: "../../../../compiler/stdruu/web.ruu" };
const $w329 = { line: 768, col: 19, file: "../../../../compiler/stdruu/web.ruu" };
const $w330 = { line: 768, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w331 = { line: 770, col: 27, file: "../../../../compiler/stdruu/web.ruu" };
const $w332 = { line: 757, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w333 = { line: 778, col: 31, file: "../../../../compiler/stdruu/web.ruu" };
const $w334 = { line: 778, col: 59, file: "../../../../compiler/stdruu/web.ruu" };
const $w335 = { line: 779, col: 10, file: "../../../../compiler/stdruu/web.ruu" };
const $w336 = { line: 776, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w337 = { line: 807, col: 12, file: "../../../../compiler/stdruu/web.ruu" };
const $w338 = { line: 807, col: 43, file: "../../../../compiler/stdruu/web.ruu" };
const $w339 = { line: 805, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w340 = { line: 820, col: 15, file: "../../../../compiler/stdruu/web.ruu" };
const $w341 = { line: 824, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w342 = { line: 824, col: 48, file: "../../../../compiler/stdruu/web.ruu" };
const $w343 = { line: 826, col: 19, file: "../../../../compiler/stdruu/web.ruu" };
const $w344 = { line: 830, col: 8, file: "../../../../compiler/stdruu/web.ruu" };
const $w345 = { line: 831, col: 28, file: "../../../../compiler/stdruu/web.ruu" };
const $w346 = { line: 832, col: 36, file: "../../../../compiler/stdruu/web.ruu" };
const $w347 = { line: 832, col: 19, file: "../../../../compiler/stdruu/web.ruu" };
const $w348 = { line: 833, col: 22, file: "../../../../compiler/stdruu/web.ruu" };
const $w349 = { line: 836, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w350 = { line: 813, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w351 = { line: 852, col: 72, file: "../../../../compiler/stdruu/web.ruu" };
const $w352 = { line: 851, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w353 = { line: 855, col: 72, file: "../../../../compiler/stdruu/web.ruu" };
const $w354 = { line: 854, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w355 = { line: 860, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w356 = { line: 861, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w357 = { line: 859, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w358 = { line: 865, col: 23, file: "../../../../compiler/stdruu/web.ruu" };
const $w359 = { line: 865, col: 45, file: "../../../../compiler/stdruu/web.ruu" };
const $w360 = { line: 865, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w361 = { line: 866, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w362 = { line: 864, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w363 = { line: 871, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w364 = { line: 872, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w365 = { line: 870, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w366 = { line: 936, col: 36, file: "../../../../compiler/stdruu/web.ruu" };
const $w367 = { line: 936, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w368 = { line: 937, col: 37, file: "../../../../compiler/stdruu/web.ruu" };
const $w369 = { line: 937, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w370 = { line: 938, col: 39, file: "../../../../compiler/stdruu/web.ruu" };
const $w371 = { line: 938, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w372 = { line: 939, col: 39, file: "../../../../compiler/stdruu/web.ruu" };
const $w373 = { line: 939, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w374 = { line: 940, col: 42, file: "../../../../compiler/stdruu/web.ruu" };
const $w375 = { line: 940, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w376 = { line: 941, col: 58, file: "../../../../compiler/stdruu/web.ruu" };
const $w377 = { line: 941, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w378 = { line: 942, col: 35, file: "../../../../compiler/stdruu/web.ruu" };
const $w379 = { line: 942, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w380 = { line: 943, col: 31, file: "../../../../compiler/stdruu/web.ruu" };
const $w381 = { line: 943, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w382 = { line: 944, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w383 = { line: 944, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w384 = { line: 945, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w385 = { line: 945, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w386 = { line: 946, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w387 = { line: 946, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w388 = { line: 947, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w389 = { line: 947, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w390 = { line: 948, col: 37, file: "../../../../compiler/stdruu/web.ruu" };
const $w391 = { line: 948, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w392 = { line: 949, col: 27, file: "../../../../compiler/stdruu/web.ruu" };
const $w393 = { line: 949, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w394 = { line: 950, col: 44, file: "../../../../compiler/stdruu/web.ruu" };
const $w395 = { line: 950, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w396 = { line: 951, col: 68, file: "../../../../compiler/stdruu/web.ruu" };
const $w397 = { line: 951, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w398 = { line: 953, col: 44, file: "../../../../compiler/stdruu/web.ruu" };
const $w399 = { line: 953, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w400 = { line: 954, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w401 = { line: 954, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w402 = { line: 957, col: 50, file: "../../../../compiler/stdruu/web.ruu" };
const $w403 = { line: 957, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w404 = { line: 958, col: 56, file: "../../../../compiler/stdruu/web.ruu" };
const $w405 = { line: 958, col: 43, file: "../../../../compiler/stdruu/web.ruu" };
const $w406 = { line: 958, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w407 = { line: 964, col: 8, file: "../../../../compiler/stdruu/web.ruu" };
const $w408 = { line: 964, col: 26, file: "../../../../compiler/stdruu/web.ruu" };
const $w409 = { line: 964, col: 50, file: "../../../../compiler/stdruu/web.ruu" };
const $w410 = { line: 965, col: 20, file: "../../../../compiler/stdruu/web.ruu" };
const $w411 = { line: 965, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w412 = { line: 962, col: 24, file: "../../../../compiler/stdruu/web.ruu" };
const $w413 = { line: 962, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w414 = { line: 961, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w415 = { line: 971, col: 8, file: "../../../../compiler/stdruu/web.ruu" };
const $w416 = { line: 971, col: 34, file: "../../../../compiler/stdruu/web.ruu" };
const $w417 = { line: 971, col: 53, file: "../../../../compiler/stdruu/web.ruu" };
const $w418 = { line: 971, col: 77, file: "../../../../compiler/stdruu/web.ruu" };
const $w419 = { line: 972, col: 20, file: "../../../../compiler/stdruu/web.ruu" };
const $w420 = { line: 972, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w421 = { line: 969, col: 17, file: "../../../../compiler/stdruu/web.ruu" };
const $w422 = { line: 969, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w423 = { line: 968, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w424 = { line: 989, col: 8, file: "../../../../compiler/stdruu/web.ruu" };
const $w425 = { line: 989, col: 34, file: "../../../../compiler/stdruu/web.ruu" };
const $w426 = { line: 989, col: 53, file: "../../../../compiler/stdruu/web.ruu" };
const $w427 = { line: 989, col: 77, file: "../../../../compiler/stdruu/web.ruu" };
const $w428 = { line: 990, col: 20, file: "../../../../compiler/stdruu/web.ruu" };
const $w429 = { line: 990, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w430 = { line: 987, col: 26, file: "../../../../compiler/stdruu/web.ruu" };
const $w431 = { line: 987, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w432 = { line: 986, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w433 = { line: 995, col: 70, file: "../../../../compiler/stdruu/web.ruu" };
const $w434 = { line: 995, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w435 = { line: 996, col: 72, file: "../../../../compiler/stdruu/web.ruu" };
const $w436 = { line: 996, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w437 = { line: 1000, col: 56, file: "../../../../compiler/stdruu/web.ruu" };
const $w438 = { line: 1000, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w439 = { line: 1024, col: 75, file: "../../../../compiler/stdruu/web.ruu" };
const $w440 = { line: 1024, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w441 = { line: 1032, col: 54, file: "../../../../compiler/stdruu/web.ruu" };
const $w442 = { line: 1033, col: 17, file: "../../../../compiler/stdruu/web.ruu" };
const $w443 = { line: 1034, col: 12, file: "../../../../compiler/stdruu/web.ruu" };
const $w444 = { line: 1034, col: 36, file: "../../../../compiler/stdruu/web.ruu" };
const $w445 = { line: 1032, col: 62, file: "../../../../compiler/stdruu/web.ruu" };
const $w446 = { line: 1032, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w447 = { line: 1031, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w448 = { line: 1039, col: 48, file: "../../../../compiler/stdruu/web.ruu" };
const $w449 = { line: 1040, col: 17, file: "../../../../compiler/stdruu/web.ruu" };
const $w450 = { line: 1041, col: 19, file: "../../../../compiler/stdruu/web.ruu" };
const $w451 = { line: 1041, col: 37, file: "../../../../compiler/stdruu/web.ruu" };
const $w452 = { line: 1039, col: 56, file: "../../../../compiler/stdruu/web.ruu" };
const $w453 = { line: 1039, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w454 = { line: 1038, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w455 = { line: 1047, col: 50, file: "../../../../compiler/stdruu/web.ruu" };
const $w456 = { line: 1048, col: 13, file: "../../../../compiler/stdruu/web.ruu" };
const $w457 = { line: 1049, col: 8, file: "../../../../compiler/stdruu/web.ruu" };
const $w458 = { line: 1049, col: 14, file: "../../../../compiler/stdruu/web.ruu" };
const $w459 = { line: 1049, col: 27, file: "../../../../compiler/stdruu/web.ruu" };
const $w460 = { line: 1049, col: 41, file: "../../../../compiler/stdruu/web.ruu" };
const $w461 = { line: 1047, col: 67, file: "../../../../compiler/stdruu/web.ruu" };
const $w462 = { line: 1047, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w463 = { line: 1046, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w464 = { line: 1055, col: 66, file: "../../../../compiler/stdruu/web.ruu" };
const $w465 = { line: 1055, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w466 = { line: 1056, col: 32, file: "../../../../compiler/stdruu/web.ruu" };
const $w467 = { line: 1056, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w468 = { line: 1062, col: 29, file: "../../../../compiler/stdruu/web.ruu" };
const $w469 = { line: 1062, col: 15, file: "../../../../compiler/stdruu/web.ruu" };
const $w470 = { line: 1074, col: 8, file: "../../../../compiler/stdruu/web.ruu" };
const $w471 = { line: 1073, col: 36, file: "../../../../compiler/stdruu/web.ruu" };
const $w472 = { line: 1061, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w473 = { line: 1092, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w474 = { line: 27, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w475 = { line: 28, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w476 = { line: 29, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w477 = { line: 30, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w478 = { line: 31, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w479 = { line: 32, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w480 = { line: 33, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w481 = { line: 34, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w482 = { line: 35, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w483 = { line: 36, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w484 = { line: 37, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w485 = { line: 38, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w486 = { line: 39, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w487 = { line: 40, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w488 = { line: 41, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w489 = { line: 42, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w490 = { line: 43, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w491 = { line: 44, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w492 = { line: 45, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w493 = { line: 46, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w494 = { line: 47, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w495 = { line: 48, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w496 = { line: 49, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w497 = { line: 50, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w498 = { line: 51, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w499 = { line: 52, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w500 = { line: 53, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w501 = { line: 54, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w502 = { line: 55, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w503 = { line: 56, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w504 = { line: 57, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w505 = { line: 58, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w506 = { line: 59, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w507 = { line: 60, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w508 = { line: 61, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w509 = { line: 62, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w510 = { line: 63, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w511 = { line: 64, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w512 = { line: 65, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w513 = { line: 66, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w514 = { line: 67, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w515 = { line: 68, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w516 = { line: 69, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w517 = { line: 70, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w518 = { line: 71, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w519 = { line: 72, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w520 = { line: 73, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w521 = { line: 74, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w522 = { line: 75, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w523 = { line: 76, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w524 = { line: 77, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w525 = { line: 78, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w526 = { line: 79, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w527 = { line: 80, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w528 = { line: 81, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w529 = { line: 82, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w530 = { line: 83, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w531 = { line: 84, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w532 = { line: 85, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w533 = { line: 86, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w534 = { line: 87, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w535 = { line: 88, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w536 = { line: 89, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w537 = { line: 90, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w538 = { line: 91, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w539 = { line: 92, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w540 = { line: 93, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w541 = { line: 94, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w542 = { line: 95, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w543 = { line: 96, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w544 = { line: 97, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w545 = { line: 98, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w546 = { line: 99, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w547 = { line: 100, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w548 = { line: 101, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w549 = { line: 102, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w550 = { line: 103, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w551 = { line: 104, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w552 = { line: 105, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w553 = { line: 106, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w554 = { line: 107, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w555 = { line: 108, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w556 = { line: 109, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w557 = { line: 110, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w558 = { line: 111, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w559 = { line: 112, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w560 = { line: 113, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w561 = { line: 114, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w562 = { line: 115, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w563 = { line: 116, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w564 = { line: 117, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w565 = { line: 118, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w566 = { line: 119, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w567 = { line: 120, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w568 = { line: 121, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w569 = { line: 122, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w570 = { line: 123, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w571 = { line: 124, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w572 = { line: 125, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w573 = { line: 126, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w574 = { line: 135, col: 53, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w575 = { line: 135, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w576 = { line: 137, col: 88, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w577 = { line: 137, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w578 = { line: 139, col: 26, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w579 = { line: 139, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w580 = { line: 146, col: 25, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w581 = { line: 145, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w582 = { line: 148, col: 44, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w583 = { line: 148, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w584 = { line: 149, col: 55, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w585 = { line: 149, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w586 = { line: 150, col: 28, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w587 = { line: 150, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w588 = { line: 151, col: 42, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w589 = { line: 151, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w590 = { line: 152, col: 43, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w591 = { line: 152, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w592 = { line: 154, col: 47, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w593 = { line: 154, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w594 = { line: 155, col: 49, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w595 = { line: 155, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w596 = { line: 156, col: 49, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w597 = { line: 156, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w598 = { line: 157, col: 84, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w599 = { line: 157, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w600 = { line: 161, col: 25, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w601 = { line: 161, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w602 = { line: 162, col: 28, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w603 = { line: 162, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w604 = { line: 163, col: 26, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w605 = { line: 163, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w606 = { line: 164, col: 50, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w607 = { line: 164, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w608 = { line: 165, col: 45, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w609 = { line: 165, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w610 = { line: 166, col: 54, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w611 = { line: 166, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w612 = { line: 168, col: 103, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w613 = { line: 168, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w614 = { line: 169, col: 107, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w615 = { line: 169, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w616 = { line: 170, col: 36, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w617 = { line: 170, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w618 = { line: 172, col: 62, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w619 = { line: 172, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w620 = { line: 176, col: 42, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w621 = { line: 176, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w622 = { line: 177, col: 44, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w623 = { line: 177, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w624 = { line: 178, col: 48, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w625 = { line: 178, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w626 = { line: 179, col: 50, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w627 = { line: 179, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w628 = { line: 180, col: 47, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w629 = { line: 180, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w630 = { line: 181, col: 49, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w631 = { line: 181, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w632 = { line: 182, col: 42, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w633 = { line: 182, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w634 = { line: 183, col: 44, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w635 = { line: 183, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w636 = { line: 185, col: 46, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w637 = { line: 185, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w638 = { line: 186, col: 47, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w639 = { line: 186, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w640 = { line: 187, col: 47, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w641 = { line: 187, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w642 = { line: 188, col: 49, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w643 = { line: 188, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w644 = { line: 190, col: 46, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w645 = { line: 190, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w646 = { line: 192, col: 48, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w647 = { line: 192, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w648 = { line: 193, col: 48, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w649 = { line: 193, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w650 = { line: 195, col: 47, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w651 = { line: 195, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w652 = { line: 196, col: 47, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w653 = { line: 196, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w654 = { line: 197, col: 53, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w655 = { line: 197, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w656 = { line: 204, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w657 = { line: 205, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w658 = { line: 206, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w659 = { line: 207, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w660 = { line: 203, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w661 = { line: 209, col: 33, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w662 = { line: 209, col: 81, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w663 = { line: 209, col: 116, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w664 = { line: 209, col: 154, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w665 = { line: 209, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w666 = { line: 210, col: 44, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w667 = { line: 210, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w668 = { line: 212, col: 53, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w669 = { line: 212, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w670 = { line: 214, col: 44, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w671 = { line: 214, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w672 = { line: 218, col: 79, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w673 = { line: 218, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w674 = { line: 219, col: 78, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w675 = { line: 219, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w676 = { line: 220, col: 80, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w677 = { line: 220, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w678 = { line: 223, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w679 = { line: 224, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w680 = { line: 225, col: 32, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w681 = { line: 225, col: 59, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w682 = { line: 225, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w683 = { line: 226, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w684 = { line: 222, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w685 = { line: 230, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w686 = { line: 231, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w687 = { line: 232, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w688 = { line: 233, col: 31, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w689 = { line: 233, col: 58, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w690 = { line: 233, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w691 = { line: 234, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w692 = { line: 229, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w693 = { line: 240, col: 31, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w694 = { line: 240, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w695 = { line: 241, col: 31, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w696 = { line: 241, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w697 = { line: 242, col: 52, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w698 = { line: 242, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w699 = { line: 243, col: 52, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w700 = { line: 243, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w701 = { line: 245, col: 106, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w702 = { line: 245, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w703 = { line: 247, col: 78, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w704 = { line: 247, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w705 = { line: 248, col: 88, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w706 = { line: 248, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w707 = { line: 249, col: 92, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w708 = { line: 249, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w709 = { line: 250, col: 91, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w710 = { line: 250, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w711 = { line: 251, col: 125, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w712 = { line: 251, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w713 = { line: 252, col: 73, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w714 = { line: 252, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w715 = { line: 253, col: 91, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w716 = { line: 253, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w717 = { line: 254, col: 63, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w718 = { line: 254, col: 89, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w719 = { line: 254, col: 127, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w720 = { line: 254, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w721 = { line: 255, col: 25, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w722 = { line: 255, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w723 = { line: 256, col: 33, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w724 = { line: 256, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w725 = { line: 257, col: 27, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w726 = { line: 257, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w727 = { line: 259, col: 25, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w728 = { line: 259, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w729 = { line: 260, col: 33, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w730 = { line: 260, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w731 = { line: 261, col: 40, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w732 = { line: 261, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w733 = { line: 262, col: 48, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w734 = { line: 262, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w735 = { line: 263, col: 42, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w736 = { line: 263, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w737 = { line: 264, col: 40, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w738 = { line: 264, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w739 = { line: 265, col: 67, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w740 = { line: 265, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w741 = { line: 266, col: 83, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w742 = { line: 266, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w743 = { line: 267, col: 69, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w744 = { line: 267, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w745 = { line: 268, col: 84, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w746 = { line: 268, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w747 = { line: 270, col: 37, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w748 = { line: 270, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w749 = { line: 271, col: 51, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w750 = { line: 271, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w751 = { line: 272, col: 39, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w752 = { line: 272, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w753 = { line: 273, col: 124, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w754 = { line: 273, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w755 = { line: 276, col: 68, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w756 = { line: 276, col: 107, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w757 = { line: 276, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w758 = { line: 277, col: 70, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w759 = { line: 277, col: 109, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w760 = { line: 277, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w761 = { line: 278, col: 96, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w762 = { line: 278, col: 115, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w763 = { line: 278, col: 149, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w764 = { line: 278, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w765 = { line: 279, col: 98, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w766 = { line: 279, col: 117, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w767 = { line: 279, col: 151, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w768 = { line: 279, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w769 = { line: 280, col: 77, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w770 = { line: 280, col: 96, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w771 = { line: 280, col: 120, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w772 = { line: 280, col: 144, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w773 = { line: 280, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w774 = { line: 286, col: 42, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w775 = { line: 286, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w776 = { line: 287, col: 42, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w777 = { line: 287, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w778 = { line: 289, col: 46, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w779 = { line: 289, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w780 = { line: 291, col: 49, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w781 = { line: 291, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w782 = { line: 292, col: 50, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w783 = { line: 292, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w784 = { line: 293, col: 52, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w785 = { line: 293, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w786 = { line: 294, col: 50, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w787 = { line: 294, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w788 = { line: 295, col: 48, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w789 = { line: 295, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w790 = { line: 296, col: 48, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w791 = { line: 296, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w792 = { line: 297, col: 53, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w793 = { line: 297, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w794 = { line: 298, col: 50, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w795 = { line: 298, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w796 = { line: 299, col: 65, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w797 = { line: 299, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w798 = { line: 300, col: 67, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w799 = { line: 300, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w800 = { line: 302, col: 89, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w801 = { line: 302, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w802 = { line: 303, col: 91, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w803 = { line: 303, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w804 = { line: 305, col: 57, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w805 = { line: 305, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w806 = { line: 310, col: 59, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w807 = { line: 310, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w808 = { line: 313, col: 65, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w809 = { line: 313, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w810 = { line: 314, col: 49, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w811 = { line: 314, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w812 = { line: 315, col: 45, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w813 = { line: 315, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w814 = { line: 316, col: 39, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w815 = { line: 316, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w816 = { line: 320, col: 104, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w817 = { line: 320, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w818 = { line: 321, col: 130, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w819 = { line: 321, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w820 = { line: 322, col: 91, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w821 = { line: 322, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w822 = { line: 324, col: 61, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w823 = { line: 324, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w824 = { line: 326, col: 72, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w825 = { line: 326, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w826 = { line: 327, col: 111, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w827 = { line: 327, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w828 = { line: 346, col: 50, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w829 = { line: 346, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w830 = { line: 348, col: 70, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w831 = { line: 348, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w832 = { line: 349, col: 47, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w833 = { line: 349, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w834 = { line: 350, col: 48, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w835 = { line: 350, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w836 = { line: 351, col: 46, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w837 = { line: 351, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w838 = { line: 352, col: 50, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w839 = { line: 352, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w840 = { line: 353, col: 51, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w841 = { line: 353, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w842 = { line: 355, col: 67, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w843 = { line: 355, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w844 = { line: 356, col: 98, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w845 = { line: 356, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w846 = { line: 357, col: 151, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w847 = { line: 357, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w848 = { line: 362, col: 91, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w849 = { line: 362, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w850 = { line: 363, col: 61, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w851 = { line: 363, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w852 = { line: 364, col: 53, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w853 = { line: 364, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w854 = { line: 365, col: 54, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w855 = { line: 365, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w856 = { line: 366, col: 63, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w857 = { line: 366, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w858 = { line: 367, col: 64, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w859 = { line: 367, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w860 = { line: 368, col: 53, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w861 = { line: 368, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w862 = { line: 369, col: 54, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w863 = { line: 369, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w864 = { line: 374, col: 46, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w865 = { line: 374, col: 70, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w866 = { line: 374, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w867 = { line: 375, col: 65, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w868 = { line: 375, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w869 = { line: 376, col: 114, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w870 = { line: 376, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w871 = { line: 384, col: 52, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w872 = { line: 384, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w873 = { line: 385, col: 56, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w874 = { line: 385, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w875 = { line: 386, col: 55, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w876 = { line: 386, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w877 = { line: 389, col: 60, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w878 = { line: 389, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w879 = { line: 390, col: 34, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w880 = { line: 390, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w881 = { line: 391, col: 34, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w882 = { line: 391, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w883 = { line: 395, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w884 = { line: 396, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w885 = { line: 397, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w886 = { line: 398, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w887 = { line: 401, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w888 = { line: 402, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w889 = { line: 424, col: 47, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w890 = { line: 424, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w891 = { line: 427, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w892 = { line: 427, col: 20, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w893 = { line: 428, col: 6, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w894 = { line: 426, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w895 = { line: 445, col: 11, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w896 = { line: 446, col: 11, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w897 = { line: 444, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w898 = { line: 462, col: 14, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w899 = { line: 463, col: 14, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w900 = { line: 466, col: 12, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w901 = { line: 466, col: 23, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w902 = { line: 467, col: 12, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w903 = { line: 467, col: 23, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w904 = { line: 459, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w905 = { line: 477, col: 19, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w906 = { line: 477, col: 26, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w907 = { line: 477, col: 33, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w908 = { line: 478, col: 19, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w909 = { line: 478, col: 26, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w910 = { line: 478, col: 33, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w911 = { line: 479, col: 19, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w912 = { line: 479, col: 25, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w913 = { line: 479, col: 32, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w914 = { line: 476, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w915 = { line: 486, col: 11, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w916 = { line: 486, col: 24, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w917 = { line: 488, col: 14, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w918 = { line: 489, col: 12, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w919 = { line: 489, col: 24, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w920 = { line: 490, col: 12, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w921 = { line: 490, col: 24, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w922 = { line: 492, col: 16, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w923 = { line: 492, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w924 = { line: 493, col: 18, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w925 = { line: 493, col: 60, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w926 = { line: 493, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w927 = { line: 484, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w928 = { line: 501, col: 11, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w929 = { line: 501, col: 23, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w930 = { line: 501, col: 36, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w931 = { line: 501, col: 49, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w932 = { line: 502, col: 36, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w933 = { line: 502, col: 44, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w934 = { line: 502, col: 51, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w935 = { line: 504, col: 16, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w936 = { line: 504, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w937 = { line: 505, col: 18, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w938 = { line: 505, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w939 = { line: 499, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w940 = { line: 534, col: 28, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w941 = { line: 542, col: 16, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w942 = { line: 543, col: 17, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w943 = { line: 543, col: 24, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w944 = { line: 544, col: 17, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w945 = { line: 544, col: 24, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w946 = { line: 545, col: 17, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w947 = { line: 545, col: 23, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w948 = { line: 546, col: 17, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w949 = { line: 546, col: 24, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w950 = { line: 547, col: 17, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w951 = { line: 547, col: 24, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w952 = { line: 548, col: 17, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w953 = { line: 548, col: 23, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w954 = { line: 549, col: 30, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w955 = { line: 549, col: 39, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w956 = { line: 549, col: 34, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w957 = { line: 549, col: 44, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w958 = { line: 549, col: 51, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w959 = { line: 549, col: 62, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w960 = { line: 549, col: 71, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w961 = { line: 549, col: 66, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w962 = { line: 549, col: 76, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w963 = { line: 549, col: 83, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w964 = { line: 549, col: 94, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w965 = { line: 549, col: 103, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w966 = { line: 549, col: 98, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w967 = { line: 549, col: 108, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w968 = { line: 549, col: 115, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w969 = { line: 533, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w970 = { line: 591, col: 67, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w971 = { line: 591, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w972 = { line: 592, col: 73, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w973 = { line: 592, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w974 = { line: 609, col: 47, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w975 = { line: 609, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w976 = { line: 612, col: 31, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w977 = { line: 615, col: 8, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w978 = { line: 615, col: 14, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w979 = { line: 615, col: 26, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w980 = { line: 615, col: 32, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w981 = { line: 615, col: 45, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w982 = { line: 615, col: 51, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w983 = { line: 615, col: 64, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w984 = { line: 615, col: 70, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w985 = { line: 616, col: 34, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w986 = { line: 616, col: 42, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w987 = { line: 616, col: 7, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w988 = { line: 617, col: 14, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w989 = { line: 617, col: 22, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w990 = { line: 619, col: 7, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w991 = { line: 621, col: 11, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w992 = { line: 622, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w993 = { line: 622, col: 20, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w994 = { line: 611, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w995 = { line: 632, col: 11, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w996 = { line: 633, col: 11, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w997 = { line: 634, col: 11, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w998 = { line: 635, col: 22, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w999 = { line: 631, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1000 = { line: 651, col: 14, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1001 = { line: 652, col: 14, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1002 = { line: 655, col: 12, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1003 = { line: 655, col: 23, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1004 = { line: 656, col: 12, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1005 = { line: 656, col: 23, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1006 = { line: 648, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1007 = { line: 664, col: 11, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1008 = { line: 665, col: 8, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1009 = { line: 665, col: 17, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1010 = { line: 665, col: 34, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1011 = { line: 666, col: 11, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1012 = { line: 667, col: 8, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1013 = { line: 667, col: 15, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1014 = { line: 667, col: 32, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1015 = { line: 663, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1016 = { line: 675, col: 11, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1017 = { line: 675, col: 24, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1018 = { line: 677, col: 14, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1019 = { line: 678, col: 12, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1020 = { line: 678, col: 24, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1021 = { line: 679, col: 12, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1022 = { line: 679, col: 24, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1023 = { line: 681, col: 21, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1024 = { line: 682, col: 19, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1025 = { line: 682, col: 25, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1026 = { line: 683, col: 29, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1027 = { line: 684, col: 22, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1028 = { line: 685, col: 22, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1029 = { line: 690, col: 22, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1030 = { line: 690, col: 52, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1031 = { line: 690, col: 41, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1032 = { line: 690, col: 7, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1033 = { line: 691, col: 10, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1034 = { line: 693, col: 8, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1035 = { line: 695, col: 22, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1036 = { line: 673, col: 1, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1037 = { line: 8, col: 7, file: "../../../../compiler/stdruu/text.ruu" };
const $w1038 = { line: 9, col: 31, file: "../../../../compiler/stdruu/text.ruu" };
const $w1039 = { line: 9, col: 57, file: "../../../../compiler/stdruu/text.ruu" };
const $w1040 = { line: 9, col: 14, file: "../../../../compiler/stdruu/text.ruu" };
const $w1041 = { line: 10, col: 10, file: "../../../../compiler/stdruu/text.ruu" };
const $w1042 = { line: 7, col: 1, file: "../../../../compiler/stdruu/text.ruu" };
const $w1043 = { line: 15, col: 7, file: "../../../../compiler/stdruu/text.ruu" };
const $w1044 = { line: 16, col: 34, file: "../../../../compiler/stdruu/text.ruu" };
const $w1045 = { line: 16, col: 56, file: "../../../../compiler/stdruu/text.ruu" };
const $w1046 = { line: 16, col: 54, file: "../../../../compiler/stdruu/text.ruu" };
const $w1047 = { line: 16, col: 14, file: "../../../../compiler/stdruu/text.ruu" };
const $w1048 = { line: 17, col: 10, file: "../../../../compiler/stdruu/text.ruu" };
const $w1049 = { line: 14, col: 1, file: "../../../../compiler/stdruu/text.ruu" };
const $w1050 = { line: 23, col: 6, file: "../../../../compiler/stdruu/text.ruu" };
const $w1051 = { line: 24, col: 12, file: "../../../../compiler/stdruu/text.ruu" };
const $w1052 = { line: 25, col: 11, file: "../../../../compiler/stdruu/text.ruu" };
const $w1053 = { line: 26, col: 16, file: "../../../../compiler/stdruu/text.ruu" };
const $w1054 = { line: 27, col: 37, file: "../../../../compiler/stdruu/text.ruu" };
const $w1055 = { line: 27, col: 35, file: "../../../../compiler/stdruu/text.ruu" };
const $w1056 = { line: 27, col: 15, file: "../../../../compiler/stdruu/text.ruu" };
const $w1057 = { line: 28, col: 11, file: "../../../../compiler/stdruu/text.ruu" };
const $w1058 = { line: 29, col: 11, file: "../../../../compiler/stdruu/text.ruu" };
const $w1059 = { line: 22, col: 1, file: "../../../../compiler/stdruu/text.ruu" };
const $w1060 = { line: 35, col: 6, file: "../../../../compiler/stdruu/text.ruu" };
const $w1061 = { line: 36, col: 12, file: "../../../../compiler/stdruu/text.ruu" };
const $w1062 = { line: 37, col: 11, file: "../../../../compiler/stdruu/text.ruu" };
const $w1063 = { line: 38, col: 16, file: "../../../../compiler/stdruu/text.ruu" };
const $w1064 = { line: 39, col: 37, file: "../../../../compiler/stdruu/text.ruu" };
const $w1065 = { line: 39, col: 35, file: "../../../../compiler/stdruu/text.ruu" };
const $w1066 = { line: 39, col: 15, file: "../../../../compiler/stdruu/text.ruu" };
const $w1067 = { line: 40, col: 11, file: "../../../../compiler/stdruu/text.ruu" };
const $w1068 = { line: 41, col: 11, file: "../../../../compiler/stdruu/text.ruu" };
const $w1069 = { line: 34, col: 1, file: "../../../../compiler/stdruu/text.ruu" };
const $w1070 = { line: 47, col: 27, file: "../../../../compiler/stdruu/text.ruu" };
const $w1071 = { line: 47, col: 10, file: "../../../../compiler/stdruu/text.ruu" };
const $w1072 = { line: 46, col: 1, file: "../../../../compiler/stdruu/text.ruu" };
const $w1073 = { line: 52, col: 13, file: "../../../../compiler/stdruu/text.ruu" };
const $w1074 = { line: 54, col: 11, file: "../../../../compiler/stdruu/text.ruu" };
const $w1075 = { line: 55, col: 10, file: "../../../../compiler/stdruu/text.ruu" };
const $w1076 = { line: 51, col: 1, file: "../../../../compiler/stdruu/text.ruu" };
const $w1077 = { line: 62, col: 12, file: "../../../../compiler/stdruu/text.ruu" };
const $w1078 = { line: 65, col: 15, file: "../../../../compiler/stdruu/text.ruu" };
const $w1079 = { line: 66, col: 8, file: "../../../../compiler/stdruu/text.ruu" };
const $w1080 = { line: 67, col: 11, file: "../../../../compiler/stdruu/text.ruu" };
const $w1081 = { line: 71, col: 11, file: "../../../../compiler/stdruu/text.ruu" };
const $w1082 = { line: 73, col: 7, file: "../../../../compiler/stdruu/text.ruu" };
const $w1083 = { line: 59, col: 1, file: "../../../../compiler/stdruu/text.ruu" };
const $w1084 = { line: 83, col: 28, file: "../../../../compiler/stdruu/text.ruu" };
const $w1085 = { line: 84, col: 11, file: "../../../../compiler/stdruu/text.ruu" };
const $w1086 = { line: 78, col: 1, file: "../../../../compiler/stdruu/text.ruu" };
const $w1087 = { line: 43, col: 1, file: "main.ruu" };
const $w1088 = { line: 44, col: 1, file: "main.ruu" };
const $w1089 = { line: 45, col: 1, file: "main.ruu" };
const $w1090 = { line: 46, col: 1, file: "main.ruu" };
const $w1091 = { line: 47, col: 1, file: "main.ruu" };
const $w1092 = { line: 48, col: 1, file: "main.ruu" };
const $w1093 = { line: 49, col: 1, file: "main.ruu" };
const $w1094 = { line: 50, col: 1, file: "main.ruu" };
const $w1095 = { line: 51, col: 1, file: "main.ruu" };
const $w1096 = { line: 52, col: 1, file: "main.ruu" };
const $w1097 = { line: 53, col: 1, file: "main.ruu" };
const $w1098 = { line: 54, col: 1, file: "main.ruu" };
const $w1099 = { line: 55, col: 1, file: "main.ruu" };
const $w1100 = { line: 56, col: 1, file: "main.ruu" };
const $w1101 = { line: 57, col: 1, file: "main.ruu" };
const $w1102 = { line: 61, col: 1, file: "main.ruu" };
const $w1103 = { line: 80, col: 1, file: "main.ruu" };
const $w1104 = { line: 99, col: 22, file: "main.ruu" };
const $w1105 = { line: 100, col: 11, file: "main.ruu" };
const $w1106 = { line: 94, col: 1, file: "main.ruu" };
const $w1107 = { line: 106, col: 17, file: "main.ruu" };
const $w1108 = { line: 105, col: 1, file: "main.ruu" };
const $w1109 = { line: 119, col: 19, file: "main.ruu" };
const $w1110 = { line: 120, col: 22, file: "main.ruu" };
const $w1111 = { line: 121, col: 11, file: "main.ruu" };
const $w1112 = { line: 122, col: 7, file: "main.ruu" };
const $w1113 = { line: 113, col: 1, file: "main.ruu" };
const $w1114 = { line: 129, col: 21, file: "main.ruu" };
const $w1115 = { line: 128, col: 1, file: "main.ruu" };
const $w1116 = { line: 136, col: 37, file: "main.ruu" };
const $w1117 = { line: 136, col: 44, file: "main.ruu" };
const $w1118 = { line: 136, col: 47, file: "main.ruu" };
const $w1119 = { line: 136, col: 35, file: "main.ruu" };
const $w1120 = { line: 136, col: 57, file: "main.ruu" };
const $w1121 = { line: 133, col: 1, file: "main.ruu" };
const $w1122 = { line: 144, col: 8, file: "main.ruu" };
const $w1123 = { line: 144, col: 15, file: "main.ruu" };
const $w1124 = { line: 144, col: 18, file: "main.ruu" };
const $w1125 = { line: 144, col: 30, file: "main.ruu" };
const $w1126 = { line: 145, col: 7, file: "main.ruu" };
const $w1127 = { line: 140, col: 1, file: "main.ruu" };
const $w1128 = { line: 152, col: 1, file: "main.ruu" };
const $w1129 = { line: 167, col: 1, file: "main.ruu" };
const $w1130 = { line: 173, col: 1, file: "main.ruu" };
const $w1131 = { line: 182, col: 11, file: "main.ruu" };
const $w1132 = { line: 186, col: 13, file: "main.ruu" };
const $w1133 = { line: 179, col: 1, file: "main.ruu" };
const $w1134 = { line: 189, col: 1, file: "main.ruu" };
const $w1135 = { line: 190, col: 38, file: "main.ruu" };
const $w1136 = { line: 190, col: 1, file: "main.ruu" };
const $w1137 = { line: 191, col: 1, file: "main.ruu" };
const $w1138 = { line: 194, col: 58, file: "main.ruu" };
const $w1139 = { line: 193, col: 1, file: "main.ruu" };
const $w1140 = { line: 197, col: 1, file: "main.ruu" };
const $w1141 = { line: 207, col: 34, file: "main.ruu" };
const $w1142 = { line: 207, col: 1, file: "main.ruu" };
const $w1143 = { line: 208, col: 1, file: "main.ruu" };
const $w1144 = { line: 212, col: 11, file: "main.ruu" };
const $w1145 = { line: 214, col: 34, file: "main.ruu" };
const $w1146 = { line: 219, col: 39, file: "main.ruu" };
const $w1147 = { line: 222, col: 43, file: "main.ruu" };
const $w1148 = { line: 211, col: 1, file: "main.ruu" };
const $w1149 = { line: 226, col: 11, file: "main.ruu" };
const $w1150 = { line: 228, col: 46, file: "main.ruu" };
const $w1151 = { line: 229, col: 15, file: "main.ruu" };
const $w1152 = { line: 242, col: 12, file: "main.ruu" };
const $w1153 = { line: 245, col: 29, file: "main.ruu" };
const $w1154 = { line: 225, col: 1, file: "main.ruu" };
const $w1155 = { line: 265, col: 11, file: "main.ruu" };
const $w1156 = { line: 264, col: 1, file: "main.ruu" };
const $w1157 = { line: 274, col: 11, file: "main.ruu" };
const $w1158 = { line: 273, col: 1, file: "main.ruu" };
const $w1159 = { line: 290, col: 11, file: "main.ruu" };
const $w1160 = { line: 293, col: 6, file: "main.ruu" };
const $w1161 = { line: 293, col: 23, file: "main.ruu" };
const $w1162 = { line: 293, col: 48, file: "main.ruu" };
const $w1163 = { line: 310, col: 32, file: "main.ruu" };
const $w1164 = { line: 312, col: 28, file: "main.ruu" };
const $w1165 = { line: 313, col: 48, file: "main.ruu" };
const $w1166 = { line: 314, col: 20, file: "main.ruu" };
const $w1167 = { line: 318, col: 28, file: "main.ruu" };
const $w1168 = { line: 319, col: 26, file: "main.ruu" };
const $w1169 = { line: 320, col: 8, file: "main.ruu" };
const $w1170 = { line: 322, col: 38, file: "main.ruu" };
const $w1171 = { line: 332, col: 32, file: "main.ruu" };
const $w1172 = { line: 333, col: 8, file: "main.ruu" };
const $w1173 = { line: 289, col: 1, file: "main.ruu" };
const $w1174 = { line: 338, col: 11, file: "main.ruu" };
const $w1175 = { line: 341, col: 40, file: "main.ruu" };
const $w1176 = { line: 344, col: 28, file: "main.ruu" };
const $w1177 = { line: 347, col: 16, file: "main.ruu" };
const $w1178 = { line: 347, col: 26, file: "main.ruu" };
const $w1179 = { line: 347, col: 23, file: "main.ruu" };
const $w1180 = { line: 350, col: 7, file: "main.ruu" };
const $w1181 = { line: 337, col: 1, file: "main.ruu" };
const $w1182 = { line: 356, col: 11, file: "main.ruu" };
const $w1183 = { line: 358, col: 29, file: "main.ruu" };
const $w1184 = { line: 358, col: 36, file: "main.ruu" };
const $w1185 = { line: 358, col: 39, file: "main.ruu" };
const $w1186 = { line: 358, col: 43, file: "main.ruu" };
const $w1187 = { line: 360, col: 29, file: "main.ruu" };
const $w1188 = { line: 360, col: 36, file: "main.ruu" };
const $w1189 = { line: 363, col: 38, file: "main.ruu" };
const $w1190 = { line: 367, col: 46, file: "main.ruu" };
const $w1191 = { line: 355, col: 1, file: "main.ruu" };
const $w1192 = { line: 373, col: 11, file: "main.ruu" };
const $w1193 = { line: 377, col: 49, file: "main.ruu" };
const $w1194 = { line: 379, col: 58, file: "main.ruu" };
const $w1195 = { line: 372, col: 1, file: "main.ruu" };
const $w1196 = { line: 383, col: 11, file: "main.ruu" };
const $w1197 = { line: 385, col: 34, file: "main.ruu" };
const $w1198 = { line: 385, col: 37, file: "main.ruu" };
const $w1199 = { line: 382, col: 1, file: "main.ruu" };
const $w1200 = { line: 411, col: 24, file: "main.ruu" };
const $w1201 = { line: 418, col: 34, file: "main.ruu" };
const $w1202 = { line: 419, col: 35, file: "main.ruu" };
const $w1203 = { line: 403, col: 1, file: "main.ruu" };
const $w1204 = { line: 444, col: 14, file: "main.ruu" };
const $w1205 = { line: 422, col: 1, file: "main.ruu" };
const $w1206 = { line: 452, col: 15, file: "main.ruu" };
const $w1207 = { line: 454, col: 24, file: "main.ruu" };
const $w1208 = { line: 458, col: 44, file: "main.ruu" };
const $w1209 = { line: 455, col: 3, file: "main.ruu" };
const $w1210 = { line: 450, col: 1, file: "main.ruu" };
const $w1211 = { line: 466, col: 6, file: "main.ruu" };
const $w1212 = { line: 467, col: 26, file: "main.ruu" };
const $w1213 = { line: 465, col: 1, file: "main.ruu" };
const $w1214 = { line: 472, col: 6, file: "main.ruu" };
const $w1215 = { line: 473, col: 26, file: "main.ruu" };
const $w1216 = { line: 471, col: 1, file: "main.ruu" };
const $w1217 = { line: 484, col: 14, file: "main.ruu" };
const $w1218 = { line: 484, col: 21, file: "main.ruu" };
const $w1219 = { line: 485, col: 15, file: "main.ruu" };
const $w1220 = { line: 485, col: 41, file: "main.ruu" };
const $w1221 = { line: 486, col: 10, file: "main.ruu" };
const $w1222 = { line: 487, col: 7, file: "main.ruu" };
const $w1223 = { line: 480, col: 1, file: "main.ruu" };
const $w1224 = { line: 492, col: 1, file: "main.ruu" };
const $w1225 = { line: 512, col: 42, file: "main.ruu" };
const $w1226 = { line: 512, col: 18, file: "main.ruu" };
const $w1227 = { line: 512, col: 12, file: "main.ruu" };
const $w1228 = { line: 517, col: 11, file: "main.ruu" };
const $w1229 = { line: 521, col: 13, file: "main.ruu" };
const $w1230 = { line: 526, col: 53, file: "main.ruu" };
const $w1231 = { line: 526, col: 58, file: "main.ruu" };
const $w1232 = { line: 530, col: 7, file: "main.ruu" };
const $w1233 = { line: 499, col: 1, file: "main.ruu" };
const $w1234 = { line: 542, col: 3, file: "main.ruu" };
const $w1235 = { line: 540, col: 1, file: "main.ruu" };
const $w1236 = { line: 556, col: 1, file: "main.ruu" };
const $w1237 = { line: 570, col: 1, file: "main.ruu" };
const $w1238 = { line: 580, col: 42, file: "main.ruu" };
const $w1239 = { line: 580, col: 20, file: "main.ruu" };
const $w1240 = { line: 580, col: 14, file: "main.ruu" };
const $w1241 = { line: 587, col: 37, file: "main.ruu" };
const $w1242 = { line: 587, col: 42, file: "main.ruu" };
const $w1243 = { line: 587, col: 54, file: "main.ruu" };
const $w1244 = { line: 589, col: 23, file: "main.ruu" };
const $w1245 = { line: 589, col: 28, file: "main.ruu" };
const $w1246 = { line: 592, col: 7, file: "main.ruu" };
const $w1247 = { line: 595, col: 32, file: "main.ruu" };
const $w1248 = { line: 596, col: 16, file: "main.ruu" };
const $w1249 = { line: 596, col: 22, file: "main.ruu" };
const $w1250 = { line: 572, col: 1, file: "main.ruu" };
const $w1251 = { line: 606, col: 23, file: "main.ruu" };
const $w1252 = { line: 607, col: 17, file: "main.ruu" };
const $w1253 = { line: 612, col: 21, file: "main.ruu" };
const $w1254 = { line: 613, col: 7, file: "main.ruu" };
const $w1255 = { line: 599, col: 1, file: "main.ruu" };
const $w1256 = { line: 629, col: 12, file: "main.ruu" };
const $w1257 = { line: 629, col: 22, file: "main.ruu" };
const $w1258 = { line: 629, col: 19, file: "main.ruu" };
const $w1259 = { line: 630, col: 15, file: "main.ruu" };
const $w1260 = { line: 631, col: 41, file: "main.ruu" };
const $w1261 = { line: 631, col: 57, file: "main.ruu" };
const $w1262 = { line: 631, col: 3, file: "main.ruu" };
const $w1263 = { line: 631, col: 13, file: "main.ruu" };
const $w1264 = { line: 631, col: 10, file: "main.ruu" };
const $w1265 = { line: 628, col: 1, file: "main.ruu" };
const $w1266 = { line: 644, col: 9, file: "main.ruu" };
const $w1267 = { line: 644, col: 16, file: "main.ruu" };
const $w1268 = { line: 644, col: 19, file: "main.ruu" };
const $w1269 = { line: 644, col: 38, file: "main.ruu" };
const $w1270 = { line: 644, col: 45, file: "main.ruu" };
const $w1271 = { line: 645, col: 7, file: "main.ruu" };
const $w1272 = { line: 649, col: 8, file: "main.ruu" };
const $w1273 = { line: 649, col: 15, file: "main.ruu" };
const $w1274 = { line: 649, col: 18, file: "main.ruu" };
const $w1275 = { line: 649, col: 37, file: "main.ruu" };
const $w1276 = { line: 649, col: 44, file: "main.ruu" };
const $w1277 = { line: 650, col: 7, file: "main.ruu" };
const $w1278 = { line: 640, col: 1, file: "main.ruu" };
const $w1279 = { line: 659, col: 11, file: "main.ruu" };
const $w1280 = { line: 659, col: 37, file: "main.ruu" };
const $w1281 = { line: 659, col: 44, file: "main.ruu" };
const $w1282 = { line: 660, col: 7, file: "main.ruu" };
const $w1283 = { line: 664, col: 6, file: "main.ruu" };
const $w1284 = { line: 655, col: 1, file: "main.ruu" };
const $w1285 = { line: 671, col: 28, file: "main.ruu" };
const $w1286 = { line: 674, col: 7, file: "main.ruu" };
const $w1287 = { line: 668, col: 1, file: "main.ruu" };
const $w1288 = { line: 680, col: 26, file: "main.ruu" };
const $w1289 = { line: 681, col: 26, file: "main.ruu" };
const $w1290 = { line: 686, col: 19, file: "main.ruu" };
const $w1291 = { line: 689, col: 6, file: "main.ruu" };
const $w1292 = { line: 690, col: 28, file: "main.ruu" };
const $w1293 = { line: 692, col: 20, file: "main.ruu" };
const $w1294 = { line: 706, col: 11, file: "main.ruu" };
const $w1295 = { line: 706, col: 27, file: "main.ruu" };
const $w1296 = { line: 679, col: 1, file: "main.ruu" };
const $w1297 = { line: 724, col: 7, file: "main.ruu" };
const $w1298 = { line: 725, col: 26, file: "main.ruu" };
const $w1299 = { line: 726, col: 26, file: "main.ruu" };
const $w1300 = { line: 727, col: 16, file: "main.ruu" };
const $w1301 = { line: 728, col: 16, file: "main.ruu" };
const $w1302 = { line: 736, col: 6, file: "main.ruu" };
const $w1303 = { line: 736, col: 25, file: "main.ruu" };
const $w1304 = { line: 740, col: 24, file: "main.ruu" };
const $w1305 = { line: 745, col: 6, file: "main.ruu" };
const $w1306 = { line: 753, col: 7, file: "main.ruu" };
const $w1307 = { line: 754, col: 11, file: "main.ruu" };
const $w1308 = { line: 757, col: 11, file: "main.ruu" };
const $w1309 = { line: 723, col: 1, file: "main.ruu" };
const $w1310 = { line: 761, col: 6, file: "main.ruu" };
const $w1311 = { line: 762, col: 8, file: "main.ruu" };
const $w1312 = { line: 763, col: 16, file: "main.ruu" };
const $w1313 = { line: 760, col: 1, file: "main.ruu" };
const $w1314 = { line: 777, col: 27, file: "main.ruu" };
const $w1315 = { line: 778, col: 11, file: "main.ruu" };
const $w1316 = { line: 781, col: 11, file: "main.ruu" };
const $w1317 = { line: 776, col: 1, file: "main.ruu" };
const $w1318 = { line: 788, col: 18, file: "main.ruu" };
const $w1319 = { line: 788, col: 24, file: "main.ruu" };
const $w1320 = { line: 788, col: 26, file: "main.ruu" };
const $w1321 = { line: 788, col: 36, file: "main.ruu" };
const $w1322 = { line: 788, col: 38, file: "main.ruu" };
const $w1323 = { line: 791, col: 6, file: "main.ruu" };
const $w1324 = { line: 786, col: 1, file: "main.ruu" };
const $w1325 = { line: 797, col: 25, file: "main.ruu" };
const $w1326 = { line: 797, col: 27, file: "main.ruu" };
const $w1327 = { line: 797, col: 37, file: "main.ruu" };
const $w1328 = { line: 797, col: 39, file: "main.ruu" };
const $w1329 = { line: 798, col: 17, file: "main.ruu" };
const $w1330 = { line: 800, col: 14, file: "main.ruu" };
const $w1331 = { line: 801, col: 14, file: "main.ruu" };
const $w1332 = { line: 802, col: 14, file: "main.ruu" };
const $w1333 = { line: 803, col: 14, file: "main.ruu" };
const $w1334 = { line: 804, col: 14, file: "main.ruu" };
const $w1335 = { line: 810, col: 37, file: "main.ruu" };
const $w1336 = { line: 810, col: 39, file: "main.ruu" };
const $w1337 = { line: 810, col: 67, file: "main.ruu" };
const $w1338 = { line: 810, col: 69, file: "main.ruu" };
const $w1339 = { line: 810, col: 117, file: "main.ruu" };
const $w1340 = { line: 795, col: 1, file: "main.ruu" };
const $w1341 = { line: 163, col: 10, file: "../../../../compiler/stdruu/web.ruu" };
const $w1342 = { line: 162, col: 1, file: "../../../../compiler/stdruu/web.ruu" };
const $w1343 = { line: 71, col: 3, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1344 = { line: 72, col: 3, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1345 = { line: 73, col: 3, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1346 = { line: 74, col: 3, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1347 = { line: 75, col: 3, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1348 = { line: 76, col: 3, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1349 = { line: 77, col: 41, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1350 = { line: 77, col: 3, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1351 = { line: 78, col: 42, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1352 = { line: 78, col: 3, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1353 = { line: 79, col: 3, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1354 = { line: 80, col: 3, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1355 = { line: 81, col: 43, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1356 = { line: 81, col: 3, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1357 = { line: 82, col: 43, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1358 = { line: 82, col: 3, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1359 = { line: 83, col: 3, file: "../../../../compiler/stdruu/pixelsink.ruu" };
const $w1360 = { line: 246, col: 77, file: "../../../../compiler/stdruu/web.ruu" };
const $w1361 = { line: 246, col: 63, file: "../../../../compiler/stdruu/web.ruu" };
const $w1362 = { line: 246, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1363 = { line: 247, col: 89, file: "../../../../compiler/stdruu/web.ruu" };
const $w1364 = { line: 247, col: 71, file: "../../../../compiler/stdruu/web.ruu" };
const $w1365 = { line: 247, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1366 = { line: 248, col: 81, file: "../../../../compiler/stdruu/web.ruu" };
const $w1367 = { line: 248, col: 65, file: "../../../../compiler/stdruu/web.ruu" };
const $w1368 = { line: 248, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1369 = { line: 249, col: 71, file: "../../../../compiler/stdruu/web.ruu" };
const $w1370 = { line: 249, col: 55, file: "../../../../compiler/stdruu/web.ruu" };
const $w1371 = { line: 249, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1372 = { line: 250, col: 52, file: "../../../../compiler/stdruu/web.ruu" };
const $w1373 = { line: 250, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w1374 = { line: 250, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1375 = { line: 252, col: 54, file: "../../../../compiler/stdruu/web.ruu" };
const $w1376 = { line: 252, col: 63, file: "../../../../compiler/stdruu/web.ruu" };
const $w1377 = { line: 252, col: 39, file: "../../../../compiler/stdruu/web.ruu" };
const $w1378 = { line: 252, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1379 = { line: 253, col: 56, file: "../../../../compiler/stdruu/web.ruu" };
const $w1380 = { line: 253, col: 65, file: "../../../../compiler/stdruu/web.ruu" };
const $w1381 = { line: 253, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w1382 = { line: 253, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1383 = { line: 254, col: 85, file: "../../../../compiler/stdruu/web.ruu" };
const $w1384 = { line: 254, col: 94, file: "../../../../compiler/stdruu/web.ruu" };
const $w1385 = { line: 254, col: 107, file: "../../../../compiler/stdruu/web.ruu" };
const $w1386 = { line: 254, col: 63, file: "../../../../compiler/stdruu/web.ruu" };
const $w1387 = { line: 254, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1388 = { line: 255, col: 61, file: "../../../../compiler/stdruu/web.ruu" };
const $w1389 = { line: 255, col: 70, file: "../../../../compiler/stdruu/web.ruu" };
const $w1390 = { line: 255, col: 45, file: "../../../../compiler/stdruu/web.ruu" };
const $w1391 = { line: 255, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1392 = { line: 257, col: 41, file: "../../../../compiler/stdruu/web.ruu" };
const $w1393 = { line: 257, col: 26, file: "../../../../compiler/stdruu/web.ruu" };
const $w1394 = { line: 257, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1395 = { line: 258, col: 39, file: "../../../../compiler/stdruu/web.ruu" };
const $w1396 = { line: 258, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w1397 = { line: 258, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1398 = { line: 259, col: 81, file: "../../../../compiler/stdruu/web.ruu" };
const $w1399 = { line: 259, col: 67, file: "../../../../compiler/stdruu/web.ruu" };
const $w1400 = { line: 259, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1401 = { line: 260, col: 66, file: "../../../../compiler/stdruu/web.ruu" };
const $w1402 = { line: 260, col: 51, file: "../../../../compiler/stdruu/web.ruu" };
const $w1403 = { line: 260, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1404 = { line: 261, col: 74, file: "../../../../compiler/stdruu/web.ruu" };
const $w1405 = { line: 261, col: 57, file: "../../../../compiler/stdruu/web.ruu" };
const $w1406 = { line: 261, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1407 = { line: 262, col: 76, file: "../../../../compiler/stdruu/web.ruu" };
const $w1408 = { line: 262, col: 56, file: "../../../../compiler/stdruu/web.ruu" };
const $w1409 = { line: 262, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1410 = { line: 263, col: 78, file: "../../../../compiler/stdruu/web.ruu" };
const $w1411 = { line: 263, col: 57, file: "../../../../compiler/stdruu/web.ruu" };
const $w1412 = { line: 263, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1413 = { line: 264, col: 78, file: "../../../../compiler/stdruu/web.ruu" };
const $w1414 = { line: 264, col: 57, file: "../../../../compiler/stdruu/web.ruu" };
const $w1415 = { line: 264, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1416 = { line: 265, col: 73, file: "../../../../compiler/stdruu/web.ruu" };
const $w1417 = { line: 265, col: 82, file: "../../../../compiler/stdruu/web.ruu" };
const $w1418 = { line: 265, col: 56, file: "../../../../compiler/stdruu/web.ruu" };
const $w1419 = { line: 265, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1420 = { line: 267, col: 43, file: "../../../../compiler/stdruu/web.ruu" };
const $w1421 = { line: 267, col: 27, file: "../../../../compiler/stdruu/web.ruu" };
const $w1422 = { line: 267, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1423 = { line: 270, col: 56, file: "../../../../compiler/stdruu/web.ruu" };
const $w1424 = { line: 270, col: 39, file: "../../../../compiler/stdruu/web.ruu" };
const $w1425 = { line: 270, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1426 = { line: 271, col: 58, file: "../../../../compiler/stdruu/web.ruu" };
const $w1427 = { line: 271, col: 41, file: "../../../../compiler/stdruu/web.ruu" };
const $w1428 = { line: 271, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1429 = { line: 275, col: 59, file: "../../../../compiler/stdruu/web.ruu" };
const $w1430 = { line: 275, col: 42, file: "../../../../compiler/stdruu/web.ruu" };
const $w1431 = { line: 275, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1432 = { line: 276, col: 65, file: "../../../../compiler/stdruu/web.ruu" };
const $w1433 = { line: 276, col: 45, file: "../../../../compiler/stdruu/web.ruu" };
const $w1434 = { line: 276, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1435 = { line: 277, col: 67, file: "../../../../compiler/stdruu/web.ruu" };
const $w1436 = { line: 277, col: 46, file: "../../../../compiler/stdruu/web.ruu" };
const $w1437 = { line: 277, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1438 = { line: 279, col: 70, file: "../../../../compiler/stdruu/web.ruu" };
const $w1439 = { line: 279, col: 49, file: "../../../../compiler/stdruu/web.ruu" };
const $w1440 = { line: 279, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1441 = { line: 280, col: 58, file: "../../../../compiler/stdruu/web.ruu" };
const $w1442 = { line: 280, col: 41, file: "../../../../compiler/stdruu/web.ruu" };
const $w1443 = { line: 280, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1444 = { line: 282, col: 74, file: "../../../../compiler/stdruu/web.ruu" };
const $w1445 = { line: 282, col: 57, file: "../../../../compiler/stdruu/web.ruu" };
const $w1446 = { line: 282, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1447 = { line: 284, col: 26, file: "../../../../compiler/stdruu/web.ruu" };
const $w1448 = { line: 284, col: 9, file: "../../../../compiler/stdruu/web.ruu" };
const $w1449 = { line: 285, col: 29, file: "../../../../compiler/stdruu/web.ruu" };
const $w1450 = { line: 285, col: 12, file: "../../../../compiler/stdruu/web.ruu" };
const $w1451 = { line: 283, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1452 = { line: 287, col: 74, file: "../../../../compiler/stdruu/web.ruu" };
const $w1453 = { line: 287, col: 57, file: "../../../../compiler/stdruu/web.ruu" };
const $w1454 = { line: 287, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1455 = { line: 288, col: 65, file: "../../../../compiler/stdruu/web.ruu" };
const $w1456 = { line: 288, col: 45, file: "../../../../compiler/stdruu/web.ruu" };
const $w1457 = { line: 288, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1458 = { line: 289, col: 55, file: "../../../../compiler/stdruu/web.ruu" };
const $w1459 = { line: 289, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w1460 = { line: 289, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1461 = { line: 291, col: 58, file: "../../../../compiler/stdruu/web.ruu" };
const $w1462 = { line: 291, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w1463 = { line: 291, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1464 = { line: 292, col: 64, file: "../../../../compiler/stdruu/web.ruu" };
const $w1465 = { line: 292, col: 43, file: "../../../../compiler/stdruu/web.ruu" };
const $w1466 = { line: 292, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1467 = { line: 294, col: 89, file: "../../../../compiler/stdruu/web.ruu" };
const $w1468 = { line: 294, col: 68, file: "../../../../compiler/stdruu/web.ruu" };
const $w1469 = { line: 294, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1470 = { line: 295, col: 73, file: "../../../../compiler/stdruu/web.ruu" };
const $w1471 = { line: 295, col: 55, file: "../../../../compiler/stdruu/web.ruu" };
const $w1472 = { line: 295, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1473 = { line: 297, col: 76, file: "../../../../compiler/stdruu/web.ruu" };
const $w1474 = { line: 297, col: 58, file: "../../../../compiler/stdruu/web.ruu" };
const $w1475 = { line: 297, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1476 = { line: 298, col: 74, file: "../../../../compiler/stdruu/web.ruu" };
const $w1477 = { line: 298, col: 56, file: "../../../../compiler/stdruu/web.ruu" };
const $w1478 = { line: 298, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1479 = { line: 299, col: 88, file: "../../../../compiler/stdruu/web.ruu" };
const $w1480 = { line: 299, col: 65, file: "../../../../compiler/stdruu/web.ruu" };
const $w1481 = { line: 299, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1482 = { line: 300, col: 67, file: "../../../../compiler/stdruu/web.ruu" };
const $w1483 = { line: 300, col: 46, file: "../../../../compiler/stdruu/web.ruu" };
const $w1484 = { line: 300, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1485 = { line: 301, col: 76, file: "../../../../compiler/stdruu/web.ruu" };
const $w1486 = { line: 301, col: 56, file: "../../../../compiler/stdruu/web.ruu" };
const $w1487 = { line: 301, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1488 = { line: 302, col: 74, file: "../../../../compiler/stdruu/web.ruu" };
const $w1489 = { line: 302, col: 54, file: "../../../../compiler/stdruu/web.ruu" };
const $w1490 = { line: 302, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1491 = { line: 305, col: 59, file: "../../../../compiler/stdruu/web.ruu" };
const $w1492 = { line: 305, col: 42, file: "../../../../compiler/stdruu/web.ruu" };
const $w1493 = { line: 305, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1494 = { line: 306, col: 61, file: "../../../../compiler/stdruu/web.ruu" };
const $w1495 = { line: 306, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w1496 = { line: 306, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1497 = { line: 307, col: 60, file: "../../../../compiler/stdruu/web.ruu" };
const $w1498 = { line: 307, col: 42, file: "../../../../compiler/stdruu/web.ruu" };
const $w1499 = { line: 307, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1500 = { line: 308, col: 62, file: "../../../../compiler/stdruu/web.ruu" };
const $w1501 = { line: 308, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w1502 = { line: 308, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1503 = { line: 309, col: 61, file: "../../../../compiler/stdruu/web.ruu" };
const $w1504 = { line: 309, col: 43, file: "../../../../compiler/stdruu/web.ruu" };
const $w1505 = { line: 309, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1506 = { line: 310, col: 63, file: "../../../../compiler/stdruu/web.ruu" };
const $w1507 = { line: 310, col: 41, file: "../../../../compiler/stdruu/web.ruu" };
const $w1508 = { line: 310, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1509 = { line: 311, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w1510 = { line: 311, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w1511 = { line: 311, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1512 = { line: 312, col: 37, file: "../../../../compiler/stdruu/web.ruu" };
const $w1513 = { line: 312, col: 24, file: "../../../../compiler/stdruu/web.ruu" };
const $w1514 = { line: 312, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1515 = { line: 313, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w1516 = { line: 313, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w1517 = { line: 313, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1518 = { line: 314, col: 44, file: "../../../../compiler/stdruu/web.ruu" };
const $w1519 = { line: 314, col: 31, file: "../../../../compiler/stdruu/web.ruu" };
const $w1520 = { line: 314, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1521 = { line: 318, col: 72, file: "../../../../compiler/stdruu/web.ruu" };
const $w1522 = { line: 318, col: 55, file: "../../../../compiler/stdruu/web.ruu" };
const $w1523 = { line: 318, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1524 = { line: 319, col: 77, file: "../../../../compiler/stdruu/web.ruu" };
const $w1525 = { line: 319, col: 60, file: "../../../../compiler/stdruu/web.ruu" };
const $w1526 = { line: 319, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1527 = { line: 320, col: 76, file: "../../../../compiler/stdruu/web.ruu" };
const $w1528 = { line: 320, col: 58, file: "../../../../compiler/stdruu/web.ruu" };
const $w1529 = { line: 320, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1530 = { line: 321, col: 74, file: "../../../../compiler/stdruu/web.ruu" };
const $w1531 = { line: 321, col: 53, file: "../../../../compiler/stdruu/web.ruu" };
const $w1532 = { line: 321, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1533 = { line: 322, col: 79, file: "../../../../compiler/stdruu/web.ruu" };
const $w1534 = { line: 322, col: 58, file: "../../../../compiler/stdruu/web.ruu" };
const $w1535 = { line: 322, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1536 = { line: 323, col: 78, file: "../../../../compiler/stdruu/web.ruu" };
const $w1537 = { line: 323, col: 56, file: "../../../../compiler/stdruu/web.ruu" };
const $w1538 = { line: 323, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1539 = { line: 325, col: 53, file: "../../../../compiler/stdruu/web.ruu" };
const $w1540 = { line: 325, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w1541 = { line: 325, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1542 = { line: 326, col: 71, file: "../../../../compiler/stdruu/web.ruu" };
const $w1543 = { line: 326, col: 58, file: "../../../../compiler/stdruu/web.ruu" };
const $w1544 = { line: 326, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1545 = { line: 329, col: 52, file: "../../../../compiler/stdruu/web.ruu" };
const $w1546 = { line: 329, col: 39, file: "../../../../compiler/stdruu/web.ruu" };
const $w1547 = { line: 329, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1548 = { line: 330, col: 52, file: "../../../../compiler/stdruu/web.ruu" };
const $w1549 = { line: 330, col: 39, file: "../../../../compiler/stdruu/web.ruu" };
const $w1550 = { line: 330, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1551 = { line: 331, col: 56, file: "../../../../compiler/stdruu/web.ruu" };
const $w1552 = { line: 331, col: 43, file: "../../../../compiler/stdruu/web.ruu" };
const $w1553 = { line: 331, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1554 = { line: 332, col: 57, file: "../../../../compiler/stdruu/web.ruu" };
const $w1555 = { line: 332, col: 44, file: "../../../../compiler/stdruu/web.ruu" };
const $w1556 = { line: 332, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1557 = { line: 333, col: 61, file: "../../../../compiler/stdruu/web.ruu" };
const $w1558 = { line: 333, col: 36, file: "../../../../compiler/stdruu/web.ruu" };
const $w1559 = { line: 333, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1560 = { line: 336, col: 91, file: "../../../../compiler/stdruu/web.ruu" };
const $w1561 = { line: 336, col: 72, file: "../../../../compiler/stdruu/web.ruu" };
const $w1562 = { line: 336, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1563 = { line: 337, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1564 = { line: 341, col: 62, file: "../../../../compiler/stdruu/web.ruu" };
const $w1565 = { line: 341, col: 43, file: "../../../../compiler/stdruu/web.ruu" };
const $w1566 = { line: 341, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1567 = { line: 342, col: 76, file: "../../../../compiler/stdruu/web.ruu" };
const $w1568 = { line: 342, col: 55, file: "../../../../compiler/stdruu/web.ruu" };
const $w1569 = { line: 342, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1570 = { line: 343, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w1571 = { line: 343, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w1572 = { line: 343, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1573 = { line: 346, col: 33, file: "../../../../compiler/stdruu/web.ruu" };
const $w1574 = { line: 346, col: 13, file: "../../../../compiler/stdruu/web.ruu" };
const $w1575 = { line: 348, col: 57, file: "../../../../compiler/stdruu/web.ruu" };
const $w1576 = { line: 348, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w1577 = { line: 348, col: 70, file: "../../../../compiler/stdruu/web.ruu" };
const $w1578 = { line: 344, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1579 = { line: 470, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1580 = { line: 471, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1581 = { line: 472, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1582 = { line: 473, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1583 = { line: 474, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1584 = { line: 475, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1585 = { line: 476, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1586 = { line: 378, col: 45, file: "../../../../compiler/stdruu/web.ruu" };
const $w1587 = { line: 378, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1588 = { line: 380, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w1589 = { line: 380, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1590 = { line: 381, col: 41, file: "../../../../compiler/stdruu/web.ruu" };
const $w1591 = { line: 381, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1592 = { line: 382, col: 39, file: "../../../../compiler/stdruu/web.ruu" };
const $w1593 = { line: 382, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1594 = { line: 383, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w1595 = { line: 383, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1596 = { line: 384, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w1597 = { line: 384, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1598 = { line: 385, col: 39, file: "../../../../compiler/stdruu/web.ruu" };
const $w1599 = { line: 385, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1600 = { line: 386, col: 41, file: "../../../../compiler/stdruu/web.ruu" };
const $w1601 = { line: 386, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1602 = { line: 388, col: 39, file: "../../../../compiler/stdruu/web.ruu" };
const $w1603 = { line: 388, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1604 = { line: 389, col: 39, file: "../../../../compiler/stdruu/web.ruu" };
const $w1605 = { line: 389, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1606 = { line: 390, col: 44, file: "../../../../compiler/stdruu/web.ruu" };
const $w1607 = { line: 390, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1608 = { line: 391, col: 44, file: "../../../../compiler/stdruu/web.ruu" };
const $w1609 = { line: 391, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1610 = { line: 392, col: 46, file: "../../../../compiler/stdruu/web.ruu" };
const $w1611 = { line: 392, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1612 = { line: 393, col: 46, file: "../../../../compiler/stdruu/web.ruu" };
const $w1613 = { line: 393, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1614 = { line: 394, col: 48, file: "../../../../compiler/stdruu/web.ruu" };
const $w1615 = { line: 394, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1616 = { line: 395, col: 48, file: "../../../../compiler/stdruu/web.ruu" };
const $w1617 = { line: 395, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1618 = { line: 396, col: 42, file: "../../../../compiler/stdruu/web.ruu" };
const $w1619 = { line: 396, col: 63, file: "../../../../compiler/stdruu/web.ruu" };
const $w1620 = { line: 396, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1621 = { line: 397, col: 43, file: "../../../../compiler/stdruu/web.ruu" };
const $w1622 = { line: 397, col: 65, file: "../../../../compiler/stdruu/web.ruu" };
const $w1623 = { line: 397, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1624 = { line: 398, col: 46, file: "../../../../compiler/stdruu/web.ruu" };
const $w1625 = { line: 398, col: 70, file: "../../../../compiler/stdruu/web.ruu" };
const $w1626 = { line: 398, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1627 = { line: 399, col: 49, file: "../../../../compiler/stdruu/web.ruu" };
const $w1628 = { line: 399, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1629 = { line: 400, col: 46, file: "../../../../compiler/stdruu/web.ruu" };
const $w1630 = { line: 400, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1631 = { line: 402, col: 45, file: "../../../../compiler/stdruu/web.ruu" };
const $w1632 = { line: 402, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1633 = { line: 403, col: 45, file: "../../../../compiler/stdruu/web.ruu" };
const $w1634 = { line: 403, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1635 = { line: 405, col: 41, file: "../../../../compiler/stdruu/web.ruu" };
const $w1636 = { line: 405, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1637 = { line: 406, col: 47, file: "../../../../compiler/stdruu/web.ruu" };
const $w1638 = { line: 406, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1639 = { line: 408, col: 47, file: "../../../../compiler/stdruu/web.ruu" };
const $w1640 = { line: 408, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1641 = { line: 409, col: 55, file: "../../../../compiler/stdruu/web.ruu" };
const $w1642 = { line: 409, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1643 = { line: 410, col: 55, file: "../../../../compiler/stdruu/web.ruu" };
const $w1644 = { line: 410, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1645 = { line: 411, col: 49, file: "../../../../compiler/stdruu/web.ruu" };
const $w1646 = { line: 411, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1647 = { line: 412, col: 57, file: "../../../../compiler/stdruu/web.ruu" };
const $w1648 = { line: 412, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1649 = { line: 413, col: 57, file: "../../../../compiler/stdruu/web.ruu" };
const $w1650 = { line: 413, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1651 = { line: 416, col: 51, file: "../../../../compiler/stdruu/web.ruu" };
const $w1652 = { line: 416, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1653 = { line: 417, col: 52, file: "../../../../compiler/stdruu/web.ruu" };
const $w1654 = { line: 417, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1655 = { line: 419, col: 55, file: "../../../../compiler/stdruu/web.ruu" };
const $w1656 = { line: 419, col: 42, file: "../../../../compiler/stdruu/web.ruu" };
const $w1657 = { line: 419, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1658 = { line: 420, col: 56, file: "../../../../compiler/stdruu/web.ruu" };
const $w1659 = { line: 420, col: 42, file: "../../../../compiler/stdruu/web.ruu" };
const $w1660 = { line: 420, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1661 = { line: 421, col: 35, file: "../../../../compiler/stdruu/web.ruu" };
const $w1662 = { line: 421, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1663 = { line: 422, col: 36, file: "../../../../compiler/stdruu/web.ruu" };
const $w1664 = { line: 422, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1665 = { line: 423, col: 34, file: "../../../../compiler/stdruu/web.ruu" };
const $w1666 = { line: 423, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1667 = { line: 424, col: 52, file: "../../../../compiler/stdruu/web.ruu" };
const $w1668 = { line: 424, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1669 = { line: 426, col: 60, file: "../../../../compiler/stdruu/web.ruu" };
const $w1670 = { line: 426, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1671 = { line: 427, col: 58, file: "../../../../compiler/stdruu/web.ruu" };
const $w1672 = { line: 427, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1673 = { line: 428, col: 51, file: "../../../../compiler/stdruu/web.ruu" };
const $w1674 = { line: 428, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1675 = { line: 431, col: 13, file: "../../../../compiler/stdruu/web.ruu" };
const $w1676 = { line: 433, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w1677 = { line: 433, col: 62, file: "../../../../compiler/stdruu/web.ruu" };
const $w1678 = { line: 429, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1679 = { line: 436, col: 48, file: "../../../../compiler/stdruu/web.ruu" };
const $w1680 = { line: 436, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1681 = { line: 438, col: 46, file: "../../../../compiler/stdruu/web.ruu" };
const $w1682 = { line: 438, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1683 = { line: 439, col: 46, file: "../../../../compiler/stdruu/web.ruu" };
const $w1684 = { line: 439, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1685 = { line: 443, col: 52, file: "../../../../compiler/stdruu/web.ruu" };
const $w1686 = { line: 443, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w1687 = { line: 443, col: 17, file: "../../../../compiler/stdruu/web.ruu" };
const $w1688 = { line: 481, col: 57, file: "../../../../compiler/stdruu/web.ruu" };
const $w1689 = { line: 481, col: 37, file: "../../../../compiler/stdruu/web.ruu" };
const $w1690 = { line: 481, col: 14, file: "../../../../compiler/stdruu/web.ruu" };
const $w1691 = { line: 523, col: 34, file: "../../../../compiler/stdruu/web.ruu" };
const $w1692 = { line: 523, col: 52, file: "../../../../compiler/stdruu/web.ruu" };
const $w1693 = { line: 523, col: 71, file: "../../../../compiler/stdruu/web.ruu" };
const $w1694 = { line: 523, col: 120, file: "../../../../compiler/stdruu/web.ruu" };
const $w1695 = { line: 523, col: 137, file: "../../../../compiler/stdruu/web.ruu" };
const $w1696 = { line: 522, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1697 = { line: 526, col: 34, file: "../../../../compiler/stdruu/web.ruu" };
const $w1698 = { line: 526, col: 52, file: "../../../../compiler/stdruu/web.ruu" };
const $w1699 = { line: 526, col: 71, file: "../../../../compiler/stdruu/web.ruu" };
const $w1700 = { line: 526, col: 103, file: "../../../../compiler/stdruu/web.ruu" };
const $w1701 = { line: 525, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1702 = { line: 531, col: 34, file: "../../../../compiler/stdruu/web.ruu" };
const $w1703 = { line: 531, col: 52, file: "../../../../compiler/stdruu/web.ruu" };
const $w1704 = { line: 531, col: 71, file: "../../../../compiler/stdruu/web.ruu" };
const $w1705 = { line: 531, col: 91, file: "../../../../compiler/stdruu/web.ruu" };
const $w1706 = { line: 531, col: 108, file: "../../../../compiler/stdruu/web.ruu" };
const $w1707 = { line: 530, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1708 = { line: 534, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1709 = { line: 537, col: 34, file: "../../../../compiler/stdruu/web.ruu" };
const $w1710 = { line: 537, col: 52, file: "../../../../compiler/stdruu/web.ruu" };
const $w1711 = { line: 537, col: 71, file: "../../../../compiler/stdruu/web.ruu" };
const $w1712 = { line: 537, col: 102, file: "../../../../compiler/stdruu/web.ruu" };
const $w1713 = { line: 536, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1714 = { line: 539, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1715 = { line: 543, col: 19, file: "../../../../compiler/stdruu/web.ruu" };
const $w1716 = { line: 543, col: 32, file: "../../../../compiler/stdruu/web.ruu" };
const $w1717 = { line: 543, col: 42, file: "../../../../compiler/stdruu/web.ruu" };
const $w1718 = { line: 543, col: 56, file: "../../../../compiler/stdruu/web.ruu" };
const $w1719 = { line: 543, col: 67, file: "../../../../compiler/stdruu/web.ruu" };
const $w1720 = { line: 545, col: 10, file: "../../../../compiler/stdruu/web.ruu" };
const $w1721 = { line: 546, col: 18, file: "../../../../compiler/stdruu/web.ruu" };
const $w1722 = { line: 546, col: 35, file: "../../../../compiler/stdruu/web.ruu" };
const $w1723 = { line: 550, col: 24, file: "../../../../compiler/stdruu/web.ruu" };
const $w1724 = { line: 551, col: 16, file: "../../../../compiler/stdruu/web.ruu" };
const $w1725 = { line: 552, col: 17, file: "../../../../compiler/stdruu/web.ruu" };
const $w1726 = { line: 553, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w1727 = { line: 555, col: 9, file: "../../../../compiler/stdruu/web.ruu" };
const $w1728 = { line: 556, col: 14, file: "../../../../compiler/stdruu/web.ruu" };
const $w1729 = { line: 558, col: 19, file: "../../../../compiler/stdruu/web.ruu" };
const $w1730 = { line: 559, col: 9, file: "../../../../compiler/stdruu/web.ruu" };
const $w1731 = { line: 560, col: 85, file: "../../../../compiler/stdruu/web.ruu" };
const $w1732 = { line: 543, col: 74, file: "../../../../compiler/stdruu/web.ruu" };
const $w1733 = { line: 543, col: 5, file: "../../../../compiler/stdruu/web.ruu" };
const $w1734 = { line: 542, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1735 = { line: 568, col: 45, file: "../../../../compiler/stdruu/web.ruu" };
const $w1736 = { line: 568, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1737 = { line: 569, col: 68, file: "../../../../compiler/stdruu/web.ruu" };
const $w1738 = { line: 569, col: 52, file: "../../../../compiler/stdruu/web.ruu" };
const $w1739 = { line: 569, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1740 = { line: 571, col: 75, file: "../../../../compiler/stdruu/web.ruu" };
const $w1741 = { line: 571, col: 49, file: "../../../../compiler/stdruu/web.ruu" };
const $w1742 = { line: 571, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1743 = { line: 574, col: 27, file: "../../../../compiler/stdruu/web.ruu" };
const $w1744 = { line: 574, col: 11, file: "../../../../compiler/stdruu/web.ruu" };
const $w1745 = { line: 577, col: 28, file: "../../../../compiler/stdruu/web.ruu" };
const $w1746 = { line: 577, col: 15, file: "../../../../compiler/stdruu/web.ruu" };
const $w1747 = { line: 578, col: 30, file: "../../../../compiler/stdruu/web.ruu" };
const $w1748 = { line: 578, col: 24, file: "../../../../compiler/stdruu/web.ruu" };
const $w1749 = { line: 577, col: 9, file: "../../../../compiler/stdruu/web.ruu" };
const $w1750 = { line: 574, col: 5, file: "../../../../compiler/stdruu/web.ruu" };
const $w1751 = { line: 573, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1752 = { line: 586, col: 12, file: "../../../../compiler/stdruu/web.ruu" };
const $w1753 = { line: 586, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w1754 = { line: 587, col: 54, file: "../../../../compiler/stdruu/web.ruu" };
const $w1755 = { line: 587, col: 75, file: "../../../../compiler/stdruu/web.ruu" };
const $w1756 = { line: 585, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1757 = { line: 598, col: 51, file: "../../../../compiler/stdruu/web.ruu" };
const $w1758 = { line: 598, col: 36, file: "../../../../compiler/stdruu/web.ruu" };
const $w1759 = { line: 598, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1760 = { line: 599, col: 59, file: "../../../../compiler/stdruu/web.ruu" };
const $w1761 = { line: 599, col: 45, file: "../../../../compiler/stdruu/web.ruu" };
const $w1762 = { line: 599, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1763 = { line: 601, col: 57, file: "../../../../compiler/stdruu/web.ruu" };
const $w1764 = { line: 601, col: 43, file: "../../../../compiler/stdruu/web.ruu" };
const $w1765 = { line: 601, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1766 = { line: 602, col: 52, file: "../../../../compiler/stdruu/web.ruu" };
const $w1767 = { line: 602, col: 37, file: "../../../../compiler/stdruu/web.ruu" };
const $w1768 = { line: 602, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1769 = { line: 604, col: 69, file: "../../../../compiler/stdruu/web.ruu" };
const $w1770 = { line: 604, col: 53, file: "../../../../compiler/stdruu/web.ruu" };
const $w1771 = { line: 604, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1772 = { line: 605, col: 42, file: "../../../../compiler/stdruu/web.ruu" };
const $w1773 = { line: 605, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w1774 = { line: 605, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1775 = { line: 607, col: 58, file: "../../../../compiler/stdruu/web.ruu" };
const $w1776 = { line: 607, col: 41, file: "../../../../compiler/stdruu/web.ruu" };
const $w1777 = { line: 607, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1778 = { line: 617, col: 29, file: "../../../../compiler/stdruu/web.ruu" };
const $w1779 = { line: 617, col: 9, file: "../../../../compiler/stdruu/web.ruu" };
const $w1780 = { line: 618, col: 32, file: "../../../../compiler/stdruu/web.ruu" };
const $w1781 = { line: 618, col: 12, file: "../../../../compiler/stdruu/web.ruu" };
const $w1782 = { line: 616, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1783 = { line: 621, col: 86, file: "../../../../compiler/stdruu/web.ruu" };
const $w1784 = { line: 621, col: 66, file: "../../../../compiler/stdruu/web.ruu" };
const $w1785 = { line: 621, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1786 = { line: 622, col: 62, file: "../../../../compiler/stdruu/web.ruu" };
const $w1787 = { line: 622, col: 39, file: "../../../../compiler/stdruu/web.ruu" };
const $w1788 = { line: 622, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1789 = { line: 623, col: 47, file: "../../../../compiler/stdruu/web.ruu" };
const $w1790 = { line: 623, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w1791 = { line: 623, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1792 = { line: 624, col: 59, file: "../../../../compiler/stdruu/web.ruu" };
const $w1793 = { line: 624, col: 39, file: "../../../../compiler/stdruu/web.ruu" };
const $w1794 = { line: 624, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1795 = { line: 627, col: 33, file: "../../../../compiler/stdruu/web.ruu" };
const $w1796 = { line: 627, col: 13, file: "../../../../compiler/stdruu/web.ruu" };
const $w1797 = { line: 629, col: 48, file: "../../../../compiler/stdruu/web.ruu" };
const $w1798 = { line: 629, col: 28, file: "../../../../compiler/stdruu/web.ruu" };
const $w1799 = { line: 629, col: 62, file: "../../../../compiler/stdruu/web.ruu" };
const $w1800 = { line: 625, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1801 = { line: 679, col: 17, file: "../../../../compiler/stdruu/web.ruu" };
const $w1802 = { line: 680, col: 41, file: "../../../../compiler/stdruu/web.ruu" };
const $w1803 = { line: 680, col: 87, file: "../../../../compiler/stdruu/web.ruu" };
const $w1804 = { line: 680, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w1805 = { line: 679, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w1806 = { line: 678, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1807 = { line: 685, col: 17, file: "../../../../compiler/stdruu/web.ruu" };
const $w1808 = { line: 688, col: 14, file: "../../../../compiler/stdruu/web.ruu" };
const $w1809 = { line: 688, col: 70, file: "../../../../compiler/stdruu/web.ruu" };
const $w1810 = { line: 688, col: 49, file: "../../../../compiler/stdruu/web.ruu" };
const $w1811 = { line: 689, col: 23, file: "../../../../compiler/stdruu/web.ruu" };
const $w1812 = { line: 691, col: 34, file: "../../../../compiler/stdruu/web.ruu" };
const $w1813 = { line: 686, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w1814 = { line: 685, col: 37, file: "../../../../compiler/stdruu/web.ruu" };
const $w1815 = { line: 684, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1816 = { line: 696, col: 17, file: "../../../../compiler/stdruu/web.ruu" };
const $w1817 = { line: 697, col: 41, file: "../../../../compiler/stdruu/web.ruu" };
const $w1818 = { line: 697, col: 87, file: "../../../../compiler/stdruu/web.ruu" };
const $w1819 = { line: 697, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w1820 = { line: 696, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w1821 = { line: 695, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1822 = { line: 701, col: 17, file: "../../../../compiler/stdruu/web.ruu" };
const $w1823 = { line: 702, col: 41, file: "../../../../compiler/stdruu/web.ruu" };
const $w1824 = { line: 702, col: 87, file: "../../../../compiler/stdruu/web.ruu" };
const $w1825 = { line: 702, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w1826 = { line: 701, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w1827 = { line: 700, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1828 = { line: 706, col: 17, file: "../../../../compiler/stdruu/web.ruu" };
const $w1829 = { line: 708, col: 34, file: "../../../../compiler/stdruu/web.ruu" };
const $w1830 = { line: 708, col: 81, file: "../../../../compiler/stdruu/web.ruu" };
const $w1831 = { line: 708, col: 124, file: "../../../../compiler/stdruu/web.ruu" };
const $w1832 = { line: 708, col: 28, file: "../../../../compiler/stdruu/web.ruu" };
const $w1833 = { line: 709, col: 34, file: "../../../../compiler/stdruu/web.ruu" };
const $w1834 = { line: 707, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w1835 = { line: 706, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w1836 = { line: 705, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1837 = { line: 714, col: 17, file: "../../../../compiler/stdruu/web.ruu" };
const $w1838 = { line: 718, col: 17, file: "../../../../compiler/stdruu/web.ruu" };
const $w1839 = { line: 722, col: 56, file: "../../../../compiler/stdruu/web.ruu" };
const $w1840 = { line: 722, col: 69, file: "../../../../compiler/stdruu/web.ruu" };
const $w1841 = { line: 723, col: 20, file: "../../../../compiler/stdruu/web.ruu" };
const $w1842 = { line: 725, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w1843 = { line: 718, col: 11, file: "../../../../compiler/stdruu/web.ruu" };
const $w1844 = { line: 728, col: 34, file: "../../../../compiler/stdruu/web.ruu" };
const $w1845 = { line: 715, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w1846 = { line: 714, col: 37, file: "../../../../compiler/stdruu/web.ruu" };
const $w1847 = { line: 713, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1848 = { line: 794, col: 14, file: "../../../../compiler/stdruu/web.ruu" };
const $w1849 = { line: 794, col: 20, file: "../../../../compiler/stdruu/web.ruu" };
const $w1850 = { line: 794, col: 45, file: "../../../../compiler/stdruu/web.ruu" };
const $w1851 = { line: 794, col: 52, file: "../../../../compiler/stdruu/web.ruu" };
const $w1852 = { line: 795, col: 9, file: "../../../../compiler/stdruu/web.ruu" };
const $w1853 = { line: 791, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1854 = { line: 800, col: 30, file: "../../../../compiler/stdruu/web.ruu" };
const $w1855 = { line: 799, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1856 = { line: 877, col: 18, file: "../../../../compiler/stdruu/web.ruu" };
const $w1857 = { line: 877, col: 42, file: "../../../../compiler/stdruu/web.ruu" };
const $w1858 = { line: 879, col: 62, file: "../../../../compiler/stdruu/web.ruu" };
const $w1859 = { line: 879, col: 87, file: "../../../../compiler/stdruu/web.ruu" };
const $w1860 = { line: 876, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1861 = { line: 882, col: 35, file: "../../../../compiler/stdruu/web.ruu" };
const $w1862 = { line: 882, col: 60, file: "../../../../compiler/stdruu/web.ruu" };
const $w1863 = { line: 882, col: 104, file: "../../../../compiler/stdruu/web.ruu" };
const $w1864 = { line: 881, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1865 = { line: 887, col: 11, file: "../../../../compiler/stdruu/web.ruu" };
const $w1866 = { line: 888, col: 67, file: "../../../../compiler/stdruu/web.ruu" };
const $w1867 = { line: 893, col: 31, file: "../../../../compiler/stdruu/web.ruu" };
const $w1868 = { line: 893, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w1869 = { line: 894, col: 26, file: "../../../../compiler/stdruu/web.ruu" };
const $w1870 = { line: 894, col: 35, file: "../../../../compiler/stdruu/web.ruu" };
const $w1871 = { line: 897, col: 9, file: "../../../../compiler/stdruu/web.ruu" };
const $w1872 = { line: 899, col: 10, file: "../../../../compiler/stdruu/web.ruu" };
const $w1873 = { line: 885, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1874 = { line: 903, col: 12, file: "../../../../compiler/stdruu/web.ruu" };
const $w1875 = { line: 904, col: 15, file: "../../../../compiler/stdruu/web.ruu" };
const $w1876 = { line: 905, col: 10, file: "../../../../compiler/stdruu/web.ruu" };
const $w1877 = { line: 905, col: 54, file: "../../../../compiler/stdruu/web.ruu" };
const $w1878 = { line: 906, col: 10, file: "../../../../compiler/stdruu/web.ruu" };
const $w1879 = { line: 909, col: 12, file: "../../../../compiler/stdruu/web.ruu" };
const $w1880 = { line: 909, col: 34, file: "../../../../compiler/stdruu/web.ruu" };
const $w1881 = { line: 902, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1882 = { line: 915, col: 32, file: "../../../../compiler/stdruu/web.ruu" };
const $w1883 = { line: 915, col: 5, file: "../../../../compiler/stdruu/web.ruu" };
const $w1884 = { line: 916, col: 9, file: "../../../../compiler/stdruu/web.ruu" };
const $w1885 = { line: 917, col: 35, file: "../../../../compiler/stdruu/web.ruu" };
const $w1886 = { line: 917, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w1887 = { line: 919, col: 33, file: "../../../../compiler/stdruu/web.ruu" };
const $w1888 = { line: 919, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w1889 = { line: 921, col: 12, file: "../../../../compiler/stdruu/web.ruu" };
const $w1890 = { line: 921, col: 47, file: "../../../../compiler/stdruu/web.ruu" };
const $w1891 = { line: 922, col: 12, file: "../../../../compiler/stdruu/web.ruu" };
const $w1892 = { line: 922, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w1893 = { line: 922, col: 64, file: "../../../../compiler/stdruu/web.ruu" };
const $w1894 = { line: 922, col: 91, file: "../../../../compiler/stdruu/web.ruu" };
const $w1895 = { line: 923, col: 17, file: "../../../../compiler/stdruu/web.ruu" };
const $w1896 = { line: 924, col: 12, file: "../../../../compiler/stdruu/web.ruu" };
const $w1897 = { line: 924, col: 41, file: "../../../../compiler/stdruu/web.ruu" };
const $w1898 = { line: 925, col: 20, file: "../../../../compiler/stdruu/web.ruu" };
const $w1899 = { line: 926, col: 13, file: "../../../../compiler/stdruu/web.ruu" };
const $w1900 = { line: 926, col: 47, file: "../../../../compiler/stdruu/web.ruu" };
const $w1901 = { line: 927, col: 9, file: "../../../../compiler/stdruu/web.ruu" };
const $w1902 = { line: 920, col: 50, file: "../../../../compiler/stdruu/web.ruu" };
const $w1903 = { line: 920, col: 7, file: "../../../../compiler/stdruu/web.ruu" };
const $w1904 = { line: 913, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1905 = { line: 978, col: 59, file: "../../../../compiler/stdruu/web.ruu" };
const $w1906 = { line: 978, col: 41, file: "../../../../compiler/stdruu/web.ruu" };
const $w1907 = { line: 978, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1908 = { line: 979, col: 60, file: "../../../../compiler/stdruu/web.ruu" };
const $w1909 = { line: 979, col: 42, file: "../../../../compiler/stdruu/web.ruu" };
const $w1910 = { line: 979, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1911 = { line: 980, col: 59, file: "../../../../compiler/stdruu/web.ruu" };
const $w1912 = { line: 980, col: 41, file: "../../../../compiler/stdruu/web.ruu" };
const $w1913 = { line: 980, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1914 = { line: 981, col: 69, file: "../../../../compiler/stdruu/web.ruu" };
const $w1915 = { line: 981, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1916 = { line: 983, col: 71, file: "../../../../compiler/stdruu/web.ruu" };
const $w1917 = { line: 983, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1918 = { line: 1005, col: 24, file: "../../../../compiler/stdruu/web.ruu" };
const $w1919 = { line: 1007, col: 10, file: "../../../../compiler/stdruu/web.ruu" };
const $w1920 = { line: 1007, col: 28, file: "../../../../compiler/stdruu/web.ruu" };
const $w1921 = { line: 1007, col: 52, file: "../../../../compiler/stdruu/web.ruu" };
const $w1922 = { line: 1008, col: 22, file: "../../../../compiler/stdruu/web.ruu" };
const $w1923 = { line: 1008, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w1924 = { line: 1005, col: 28, file: "../../../../compiler/stdruu/web.ruu" };
const $w1925 = { line: 1005, col: 5, file: "../../../../compiler/stdruu/web.ruu" };
const $w1926 = { line: 1004, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1927 = { line: 1011, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w1928 = { line: 1011, col: 25, file: "../../../../compiler/stdruu/web.ruu" };
const $w1929 = { line: 1011, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1930 = { line: 1012, col: 63, file: "../../../../compiler/stdruu/web.ruu" };
const $w1931 = { line: 1012, col: 42, file: "../../../../compiler/stdruu/web.ruu" };
const $w1932 = { line: 1012, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1933 = { line: 1013, col: 59, file: "../../../../compiler/stdruu/web.ruu" };
const $w1934 = { line: 1013, col: 37, file: "../../../../compiler/stdruu/web.ruu" };
const $w1935 = { line: 1013, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1936 = { line: 1014, col: 60, file: "../../../../compiler/stdruu/web.ruu" };
const $w1937 = { line: 1014, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w1938 = { line: 1014, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1939 = { line: 1015, col: 63, file: "../../../../compiler/stdruu/web.ruu" };
const $w1940 = { line: 1015, col: 42, file: "../../../../compiler/stdruu/web.ruu" };
const $w1941 = { line: 1015, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1942 = { line: 1016, col: 59, file: "../../../../compiler/stdruu/web.ruu" };
const $w1943 = { line: 1016, col: 42, file: "../../../../compiler/stdruu/web.ruu" };
const $w1944 = { line: 1016, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1945 = { line: 1017, col: 63, file: "../../../../compiler/stdruu/web.ruu" };
const $w1946 = { line: 1017, col: 46, file: "../../../../compiler/stdruu/web.ruu" };
const $w1947 = { line: 1017, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1948 = { line: 1018, col: 62, file: "../../../../compiler/stdruu/web.ruu" };
const $w1949 = { line: 1018, col: 44, file: "../../../../compiler/stdruu/web.ruu" };
const $w1950 = { line: 1018, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1951 = { line: 1019, col: 58, file: "../../../../compiler/stdruu/web.ruu" };
const $w1952 = { line: 1019, col: 40, file: "../../../../compiler/stdruu/web.ruu" };
const $w1953 = { line: 1019, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1954 = { line: 1020, col: 86, file: "../../../../compiler/stdruu/web.ruu" };
const $w1955 = { line: 1020, col: 3, file: "../../../../compiler/stdruu/web.ruu" };
const $w1956 = { line: 1028, col: 60, file: "../../../../compiler/stdruu/web.ruu" };
const $w1957 = { line: 1028, col: 38, file: "../../../../compiler/stdruu/web.ruu" };
const $w1958 = { line: 1028, col: 17, file: "../../../../compiler/stdruu/web.ruu" };
const $w1959 = { line: 509, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1960 = { line: 510, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1961 = { line: 513, col: 36, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1962 = { line: 513, col: 56, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1963 = { line: 511, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1964 = { line: 517, col: 34, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1965 = { line: 517, col: 57, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1966 = { line: 515, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1967 = { line: 519, col: 98, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1968 = { line: 519, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1969 = { line: 520, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1970 = { line: 521, col: 41, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1971 = { line: 521, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1972 = { line: 522, col: 42, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1973 = { line: 522, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1974 = { line: 523, col: 43, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1975 = { line: 523, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1976 = { line: 524, col: 43, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1977 = { line: 524, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1978 = { line: 525, col: 43, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1979 = { line: 525, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1980 = { line: 526, col: 43, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1981 = { line: 526, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1982 = { line: 528, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1983 = { line: 700, col: 12, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1984 = { line: 702, col: 16, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1985 = { line: 702, col: 31, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1986 = { line: 702, col: 47, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1987 = { line: 702, col: 63, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1988 = { line: 703, col: 38, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1989 = { line: 703, col: 46, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1990 = { line: 703, col: 53, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1991 = { line: 699, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1992 = { line: 708, col: 12, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1993 = { line: 707, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1994 = { line: 713, col: 36, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1995 = { line: 713, col: 56, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1996 = { line: 711, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1997 = { line: 718, col: 14, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1998 = { line: 718, col: 50, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w1999 = { line: 718, col: 96, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2000 = { line: 719, col: 9, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2001 = { line: 715, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2002 = { line: 723, col: 12, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2003 = { line: 723, col: 53, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2004 = { line: 724, col: 26, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2005 = { line: 722, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2006 = { line: 727, col: 12, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2007 = { line: 726, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2008 = { line: 730, col: 41, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2009 = { line: 730, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2010 = { line: 731, col: 42, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2011 = { line: 731, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2012 = { line: 732, col: 43, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2013 = { line: 732, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2014 = { line: 733, col: 43, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2015 = { line: 733, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2016 = { line: 734, col: 43, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2017 = { line: 734, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2018 = { line: 735, col: 43, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2019 = { line: 735, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2020 = { line: 738, col: 12, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2021 = { line: 739, col: 12, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2022 = { line: 739, col: 24, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2023 = { line: 739, col: 36, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2024 = { line: 739, col: 48, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2025 = { line: 746, col: 18, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2026 = { line: 747, col: 18, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2027 = { line: 748, col: 17, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2028 = { line: 748, col: 31, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2029 = { line: 749, col: 17, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2030 = { line: 749, col: 31, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2031 = { line: 750, col: 23, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2032 = { line: 750, col: 33, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2033 = { line: 751, col: 23, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2034 = { line: 751, col: 33, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2035 = { line: 752, col: 27, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2036 = { line: 753, col: 27, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2037 = { line: 754, col: 34, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2038 = { line: 754, col: 42, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2039 = { line: 754, col: 68, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2040 = { line: 754, col: 79, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2041 = { line: 754, col: 5, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2042 = { line: 755, col: 20, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2043 = { line: 756, col: 20, file: "../../../../compiler/stdruu/canvas.ruu" };
const $w2044 = { line: 737, col: 3, file: "../../../../compiler/stdruu/canvas.ruu" };

const $c_canvas__PI = 3.141592653589793;
const $c_canvas__TAU = 6.283185307179586;
const $c_MARGIN = 18;
const $c_HEADER_H = 118;
const $c_CARD_Y = 118;
const $c_CARD_H = 104;
const $c_LIST_TOP = 236;
const $c_ROW_H = 74;
const $c_ROW_GAP = 10;
const $c_BAR_H = 66;
const $c_FIELD_H = 52;
const $c_REVEAL_W = 78;
const $c_REVEAL_AT = 40;
const $c_RADIUS = 16;
function $f_pixelsink__rgba($v__f_pixelsink__rgba_r, $v__f_pixelsink__rgba_g, $v__f_pixelsink__rgba_b, $v__f_pixelsink__rgba_a) {
  if (++R.calls.depth > 10000) R.stackTrap($w11);
  R.calls.last = $w11;
  try {
    return R.intOp("|", R.intOp("|", R.intOp("|", R.intOp("<<", R.intOp("&", $v__f_pixelsink__rgba_r, 255n, "uint32", $w1), 24n, "uint32", $w2), R.intOp("<<", R.intOp("&", $v__f_pixelsink__rgba_g, 255n, "uint32", $w3), 16n, "uint32", $w4), "uint32", $w5), R.intOp("<<", R.intOp("&", $v__f_pixelsink__rgba_b, 255n, "uint32", $w6), 8n, "uint32", $w7), "uint32", $w8), R.intOp("&", $v__f_pixelsink__rgba_a, 255n, "uint32", $w9), "uint32", $w10);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_pixelsink__alpha($v__f_pixelsink__alpha_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w13);
  R.calls.last = $w13;
  try {
    return R.intOp("&", $v__f_pixelsink__alpha_c, 255n, "uint32", $w12);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_pixelsink__null_sink($v__f_pixelsink__null_sink_w, $v__f_pixelsink__null_sink_h) {
  if (++R.calls.depth > 10000) R.stackTrap($w14);
  R.calls.last = $w14;
  try {
    return R.struct("pixelsink::NullSink", { w: $v__f_pixelsink__null_sink_w, h: $v__f_pixelsink__null_sink_h });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_pixelsink__charset() {
  if (++R.calls.depth > 10000) R.stackTrap($w15);
  R.calls.last = $w15;
  try {
    return " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_pixelsink__glyph_bits() {
  if (++R.calls.depth > 10000) R.stackTrap($w16);
  R.calls.last = $w16;
  try {
    return R.vec_from([0n, 134353028n, 10570n, 368409920n, 491197888n, 277942561n, 340857920n, 4228n, 136382532n, 71438466n, 340201792n, 139432064n, 2294284288n, 491520n, 207618048n, 1118464n, 145041732n, 474091716n, 505553190n, 211032335n, 138908868n, 211033135n, 211065894n, 69341455n, 211065126n, 210183462n, 207624384n, 1147148480n, 272699648n, 15744000n, 71569472n, 134357316n, 202814758n, 311928102n, 244620583n, 210797862n, 244622631n, 504405039n, 34642991n, 479626534n, 311737641n, 474091662n, 211034376n, 307334313n, 504398881n, 588830577n, 589092465n, 211068198n, 34841895n, 8803099942n, 307471655n, 210897190n, 138547342n, 211068201n, 207922473n, 599442993n, 311630121n, 138553674n, 504434959n, 471926862n, 8521760n, 478421262n, 324n, 503316480n, 130n, 1016379392n, 244620321n, 202414080n, 479508744n, 477149184n, 69437764n, 6921959424n, 311729185n, 474093572n, 4639170568n, 307336225n, 474091654n, 727362560n, 311729152n, 211064832n, 1318362112n, 9069443072n, 34905088n, 247576576n, 404823106n, 479503360n, 145041408n, 928564224n, 308487168n, 2292491264n, 505560064n, 272767112n, 138547332n, 71446658n, 170n]);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_pixelsink__text_width($v__f_pixelsink__text_width_text, $v__f_pixelsink__text_width_scale) {
  if (++R.calls.depth > 10000) R.stackTrap($w22);
  R.calls.last = $w22;
  try {
    let $v_1_n_1 = Number(R.fit(R.strCall("string::char_len", [$v__f_pixelsink__text_width_text], $w17), "int32", $w18));
    if (($v_1_n_1 === 0)) {
        return 0n;
    }
    return BigInt(R.mulN(R.ckN(R.mulN(6, $v_1_n_1, -2147483648, 2147483647, "int32", $w19) - 1, -2147483648, 2147483647, "int32", $w20), Number($v__f_pixelsink__text_width_scale), -2147483648, 2147483647, "int32", $w21));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_pixelsink__text_height($v__f_pixelsink__text_height_scale) {
  if (++R.calls.depth > 10000) R.stackTrap($w24);
  R.calls.last = $w24;
  try {
    return R.mulB(7n, $v__f_pixelsink__text_height_scale, -2147483648n, 2147483647n, "int32", $w23);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__web_query($v__f_web__web_query_root, $v__f_web__web_query_sel, $hostWhere) { return R.hostCall("web_query", [$v__f_web__web_query_root, $v__f_web__web_query_sel], ["int32","string"], "int32", $hostWhere ?? $w25); }
function $f_web__web_query_all($v__f_web__web_query_all_root, $v__f_web__web_query_all_sel, $hostWhere) { return R.hostCall("web_query_all", [$v__f_web__web_query_all_root, $v__f_web__web_query_all_sel], ["int32","string"], "string", $hostWhere ?? $w26); }
function $f_web__web_closest($v__f_web__web_closest_h, $v__f_web__web_closest_sel, $hostWhere) { return R.hostCall("web_closest", [$v__f_web__web_closest_h, $v__f_web__web_closest_sel], ["int32","string"], "int32", $hostWhere ?? $w27); }
function $f_web__web_matches($v__f_web__web_matches_h, $v__f_web__web_matches_sel, $hostWhere) { return R.hostCall("web_matches", [$v__f_web__web_matches_h, $v__f_web__web_matches_sel], ["int32","string"], "bool", $hostWhere ?? $w28); }
function $f_web__web_by_id($v__f_web__web_by_id_id, $hostWhere) { return R.hostCall("web_by_id", [$v__f_web__web_by_id_id], ["string"], "int32", $hostWhere ?? $w29); }
function $f_web__web_create($v__f_web__web_create_tag, $hostWhere) { return R.hostCall("web_create", [$v__f_web__web_create_tag], ["string"], "int32", $hostWhere ?? $w30); }
function $f_web__web_create_ns($v__f_web__web_create_ns_ns, $v__f_web__web_create_ns_tag, $hostWhere) { return R.hostCall("web_create_ns", [$v__f_web__web_create_ns_ns, $v__f_web__web_create_ns_tag], ["string","string"], "int32", $hostWhere ?? $w31); }
function $f_web__web_create_text($v__f_web__web_create_text_s, $hostWhere) { return R.hostCall("web_create_text", [$v__f_web__web_create_text_s], ["string"], "int32", $hostWhere ?? $w32); }
function $f_web__web_append($v__f_web__web_append_p, $v__f_web__web_append_c, $hostWhere) { return R.hostCall("web_append", [$v__f_web__web_append_p, $v__f_web__web_append_c], ["int32","int32"], "unit", $hostWhere ?? $w33); }
function $f_web__web_prepend($v__f_web__web_prepend_p, $v__f_web__web_prepend_c, $hostWhere) { return R.hostCall("web_prepend", [$v__f_web__web_prepend_p, $v__f_web__web_prepend_c], ["int32","int32"], "unit", $hostWhere ?? $w34); }
function $f_web__web_insert_before($v__f_web__web_insert_before_p, $v__f_web__web_insert_before_c, $v__f_web__web_insert_before_r, $hostWhere) { return R.hostCall("web_insert_before", [$v__f_web__web_insert_before_p, $v__f_web__web_insert_before_c, $v__f_web__web_insert_before_r], ["int32","int32","int32"], "unit", $hostWhere ?? $w35); }
function $f_web__web_replace($v__f_web__web_replace_prev, $v__f_web__web_replace_n, $hostWhere) { return R.hostCall("web_replace", [$v__f_web__web_replace_prev, $v__f_web__web_replace_n], ["int32","int32"], "unit", $hostWhere ?? $w36); }
function $f_web__web_remove($v__f_web__web_remove_h, $hostWhere) { return R.hostCall("web_remove", [$v__f_web__web_remove_h], ["int32"], "unit", $hostWhere ?? $w37); }
function $f_web__web_clear($v__f_web__web_clear_h, $hostWhere) { return R.hostCall("web_clear", [$v__f_web__web_clear_h], ["int32"], "unit", $hostWhere ?? $w38); }
function $f_web__web_clone($v__f_web__web_clone_h, $v__f_web__web_clone_deep, $hostWhere) { return R.hostCall("web_clone", [$v__f_web__web_clone_h, $v__f_web__web_clone_deep], ["int32","bool"], "int32", $hostWhere ?? $w39); }
function $f_web__web_parent($v__f_web__web_parent_h, $hostWhere) { return R.hostCall("web_parent", [$v__f_web__web_parent_h], ["int32"], "int32", $hostWhere ?? $w40); }
function $f_web__web_children($v__f_web__web_children_h, $hostWhere) { return R.hostCall("web_children", [$v__f_web__web_children_h], ["int32"], "string", $hostWhere ?? $w41); }
function $f_web__web_first_child($v__f_web__web_first_child_h, $hostWhere) { return R.hostCall("web_first_child", [$v__f_web__web_first_child_h], ["int32"], "int32", $hostWhere ?? $w42); }
function $f_web__web_next_sibling($v__f_web__web_next_sibling_h, $hostWhere) { return R.hostCall("web_next_sibling", [$v__f_web__web_next_sibling_h], ["int32"], "int32", $hostWhere ?? $w43); }
function $f_web__web_prev_sibling($v__f_web__web_prev_sibling_h, $hostWhere) { return R.hostCall("web_prev_sibling", [$v__f_web__web_prev_sibling_h], ["int32"], "int32", $hostWhere ?? $w44); }
function $f_web__web_contains($v__f_web__web_contains_a, $v__f_web__web_contains_b, $hostWhere) { return R.hostCall("web_contains", [$v__f_web__web_contains_a, $v__f_web__web_contains_b], ["int32","int32"], "bool", $hostWhere ?? $w45); }
function $f_web__web_release($v__f_web__web_release_h, $hostWhere) { return R.hostCall("web_release", [$v__f_web__web_release_h], ["int32"], "unit", $hostWhere ?? $w46); }
function $f_web__web_tag($v__f_web__web_tag_h, $hostWhere) { return R.hostCall("web_tag", [$v__f_web__web_tag_h], ["int32"], "string", $hostWhere ?? $w47); }
function $f_web__web_set_text($v__f_web__web_set_text_h, $v__f_web__web_set_text_s, $hostWhere) { return R.hostCall("web_set_text", [$v__f_web__web_set_text_h, $v__f_web__web_set_text_s], ["int32","string"], "unit", $hostWhere ?? $w48); }
function $f_web__web_get_text($v__f_web__web_get_text_h, $hostWhere) { return R.hostCall("web_get_text", [$v__f_web__web_get_text_h], ["int32"], "string", $hostWhere ?? $w49); }
function $f_web__web_set_html($v__f_web__web_set_html_h, $v__f_web__web_set_html_s, $hostWhere) { return R.hostCall("web_set_html", [$v__f_web__web_set_html_h, $v__f_web__web_set_html_s], ["int32","string"], "unit", $hostWhere ?? $w50); }
function $f_web__web_append_html($v__f_web__web_append_html_h, $v__f_web__web_append_html_s, $hostWhere) { return R.hostCall("web_append_html", [$v__f_web__web_append_html_h, $v__f_web__web_append_html_s], ["int32","string"], "unit", $hostWhere ?? $w51); }
function $f_web__web_prepend_html($v__f_web__web_prepend_html_h, $v__f_web__web_prepend_html_s, $hostWhere) { return R.hostCall("web_prepend_html", [$v__f_web__web_prepend_html_h, $v__f_web__web_prepend_html_s], ["int32","string"], "unit", $hostWhere ?? $w52); }
function $f_web__web_set_html_raw($v__f_web__web_set_html_raw_h, $v__f_web__web_set_html_raw_s, $hostWhere) { return R.hostCall("web_set_html_raw", [$v__f_web__web_set_html_raw_h, $v__f_web__web_set_html_raw_s], ["int32","string"], "unit", $hostWhere ?? $w53); }
function $f_web__web_get_html($v__f_web__web_get_html_h, $hostWhere) { return R.hostCall("web_get_html", [$v__f_web__web_get_html_h], ["int32"], "string", $hostWhere ?? $w54); }
function $f_web__web_set_attr($v__f_web__web_set_attr_h, $v__f_web__web_set_attr_k, $v__f_web__web_set_attr_v, $hostWhere) { return R.hostCall("web_set_attr", [$v__f_web__web_set_attr_h, $v__f_web__web_set_attr_k, $v__f_web__web_set_attr_v], ["int32","string","string"], "unit", $hostWhere ?? $w55); }
function $f_web__web_get_attr($v__f_web__web_get_attr_h, $v__f_web__web_get_attr_k, $hostWhere) { return R.hostCall("web_get_attr", [$v__f_web__web_get_attr_h, $v__f_web__web_get_attr_k], ["int32","string"], "string", $hostWhere ?? $w56); }
function $f_web__web_has_attr($v__f_web__web_has_attr_h, $v__f_web__web_has_attr_k, $hostWhere) { return R.hostCall("web_has_attr", [$v__f_web__web_has_attr_h, $v__f_web__web_has_attr_k], ["int32","string"], "bool", $hostWhere ?? $w57); }
function $f_web__web_remove_attr($v__f_web__web_remove_attr_h, $v__f_web__web_remove_attr_k, $hostWhere) { return R.hostCall("web_remove_attr", [$v__f_web__web_remove_attr_h, $v__f_web__web_remove_attr_k], ["int32","string"], "unit", $hostWhere ?? $w58); }
function $f_web__web_class_add($v__f_web__web_class_add_h, $v__f_web__web_class_add_c, $hostWhere) { return R.hostCall("web_class_add", [$v__f_web__web_class_add_h, $v__f_web__web_class_add_c], ["int32","string"], "unit", $hostWhere ?? $w59); }
function $f_web__web_class_remove($v__f_web__web_class_remove_h, $v__f_web__web_class_remove_c, $hostWhere) { return R.hostCall("web_class_remove", [$v__f_web__web_class_remove_h, $v__f_web__web_class_remove_c], ["int32","string"], "unit", $hostWhere ?? $w60); }
function $f_web__web_class_toggle($v__f_web__web_class_toggle_h, $v__f_web__web_class_toggle_c, $v__f_web__web_class_toggle_force, $hostWhere) { return R.hostCall("web_class_toggle", [$v__f_web__web_class_toggle_h, $v__f_web__web_class_toggle_c, $v__f_web__web_class_toggle_force], ["int32","string","bool"], "bool", $hostWhere ?? $w61); }
function $f_web__web_class_has($v__f_web__web_class_has_h, $v__f_web__web_class_has_c, $hostWhere) { return R.hostCall("web_class_has", [$v__f_web__web_class_has_h, $v__f_web__web_class_has_c], ["int32","string"], "bool", $hostWhere ?? $w62); }
function $f_web__web_set_style($v__f_web__web_set_style_h, $v__f_web__web_set_style_k, $v__f_web__web_set_style_v, $hostWhere) { return R.hostCall("web_set_style", [$v__f_web__web_set_style_h, $v__f_web__web_set_style_k, $v__f_web__web_set_style_v], ["int32","string","string"], "unit", $hostWhere ?? $w63); }
function $f_web__web_get_style($v__f_web__web_get_style_h, $v__f_web__web_get_style_k, $hostWhere) { return R.hostCall("web_get_style", [$v__f_web__web_get_style_h, $v__f_web__web_get_style_k], ["int32","string"], "string", $hostWhere ?? $w64); }
function $f_web__web_computed_style($v__f_web__web_computed_style_h, $v__f_web__web_computed_style_k, $hostWhere) { return R.hostCall("web_computed_style", [$v__f_web__web_computed_style_h, $v__f_web__web_computed_style_k], ["int32","string"], "string", $hostWhere ?? $w65); }
function $f_web__web_remove_style($v__f_web__web_remove_style_h, $v__f_web__web_remove_style_k, $hostWhere) { return R.hostCall("web_remove_style", [$v__f_web__web_remove_style_h, $v__f_web__web_remove_style_k], ["int32","string"], "unit", $hostWhere ?? $w66); }
function $f_web__web_dataset_set($v__f_web__web_dataset_set_h, $v__f_web__web_dataset_set_k, $v__f_web__web_dataset_set_v, $hostWhere) { return R.hostCall("web_dataset_set", [$v__f_web__web_dataset_set_h, $v__f_web__web_dataset_set_k, $v__f_web__web_dataset_set_v], ["int32","string","string"], "unit", $hostWhere ?? $w67); }
function $f_web__web_dataset_get($v__f_web__web_dataset_get_h, $v__f_web__web_dataset_get_k, $hostWhere) { return R.hostCall("web_dataset_get", [$v__f_web__web_dataset_get_h, $v__f_web__web_dataset_get_k], ["int32","string"], "string", $hostWhere ?? $w68); }
function $f_web__web_prop_str($v__f_web__web_prop_str_h, $v__f_web__web_prop_str_k, $hostWhere) { return R.hostCall("web_prop_str", [$v__f_web__web_prop_str_h, $v__f_web__web_prop_str_k], ["int32","string"], "string", $hostWhere ?? $w69); }
function $f_web__web_prop_num($v__f_web__web_prop_num_h, $v__f_web__web_prop_num_k, $hostWhere) { return R.hostCall("web_prop_num", [$v__f_web__web_prop_num_h, $v__f_web__web_prop_num_k], ["int32","string"], "float64", $hostWhere ?? $w70); }
function $f_web__web_prop_bool($v__f_web__web_prop_bool_h, $v__f_web__web_prop_bool_k, $hostWhere) { return R.hostCall("web_prop_bool", [$v__f_web__web_prop_bool_h, $v__f_web__web_prop_bool_k], ["int32","string"], "bool", $hostWhere ?? $w71); }
function $f_web__web_set_prop_str($v__f_web__web_set_prop_str_h, $v__f_web__web_set_prop_str_k, $v__f_web__web_set_prop_str_v, $hostWhere) { return R.hostCall("web_set_prop_str", [$v__f_web__web_set_prop_str_h, $v__f_web__web_set_prop_str_k, $v__f_web__web_set_prop_str_v], ["int32","string","string"], "unit", $hostWhere ?? $w72); }
function $f_web__web_set_prop_num($v__f_web__web_set_prop_num_h, $v__f_web__web_set_prop_num_k, $v__f_web__web_set_prop_num_v, $hostWhere) { return R.hostCall("web_set_prop_num", [$v__f_web__web_set_prop_num_h, $v__f_web__web_set_prop_num_k, $v__f_web__web_set_prop_num_v], ["int32","string","float64"], "unit", $hostWhere ?? $w73); }
function $f_web__web_set_prop_bool($v__f_web__web_set_prop_bool_h, $v__f_web__web_set_prop_bool_k, $v__f_web__web_set_prop_bool_v, $hostWhere) { return R.hostCall("web_set_prop_bool", [$v__f_web__web_set_prop_bool_h, $v__f_web__web_set_prop_bool_k, $v__f_web__web_set_prop_bool_v], ["int32","string","bool"], "unit", $hostWhere ?? $w74); }
function $f_web__web_call($v__f_web__web_call_h, $v__f_web__web_call_name, $v__f_web__web_call_arg, $hostWhere) { return R.hostCall("web_call", [$v__f_web__web_call_h, $v__f_web__web_call_name, $v__f_web__web_call_arg], ["int32","string","string"], "unit", $hostWhere ?? $w75); }
function $f_web__web_rect($v__f_web__web_rect_h, $v__f_web__web_rect_i, $hostWhere) { return R.hostCall("web_rect", [$v__f_web__web_rect_h, $v__f_web__web_rect_i], ["int32","int32"], "float64", $hostWhere ?? $w76); }
function $f_web__web_scroll_into_view($v__f_web__web_scroll_into_view_h, $hostWhere) { return R.hostCall("web_scroll_into_view", [$v__f_web__web_scroll_into_view_h], ["int32"], "unit", $hostWhere ?? $w77); }
function $f_web__web_form_pairs($v__f_web__web_form_pairs_h, $hostWhere) { return R.hostCall("web_form_pairs", [$v__f_web__web_form_pairs_h], ["int32"], "string", $hostWhere ?? $w78); }
function $f_web__web_form_valid($v__f_web__web_form_valid_h, $hostWhere) { return R.hostCall("web_form_valid", [$v__f_web__web_form_valid_h], ["int32"], "bool", $hostWhere ?? $w79); }
function $f_web__web_form_message($v__f_web__web_form_message_h, $hostWhere) { return R.hostCall("web_form_message", [$v__f_web__web_form_message_h], ["int32"], "string", $hostWhere ?? $w80); }
function $f_web__web_input_files($v__f_web__web_input_files_h, $hostWhere) { return R.hostCall("web_input_files", [$v__f_web__web_input_files_h], ["int32"], "int32", $hostWhere ?? $w81); }
function $f_web__web_input_file($v__f_web__web_input_file_h, $v__f_web__web_input_file_i, $hostWhere) { return R.hostCall("web_input_file", [$v__f_web__web_input_file_h, $v__f_web__web_input_file_i], ["int32","int32"], "int32", $hostWhere ?? $w82); }
function $f_web__web_file_name($v__f_web__web_file_name_f, $hostWhere) { return R.hostCall("web_file_name", [$v__f_web__web_file_name_f], ["int32"], "string", $hostWhere ?? $w83); }
function $f_web__web_file_size($v__f_web__web_file_size_f, $hostWhere) { return R.hostCall("web_file_size", [$v__f_web__web_file_size_f], ["int32"], "float64", $hostWhere ?? $w84); }
function $f_web__web_file_type($v__f_web__web_file_type_f, $hostWhere) { return R.hostCall("web_file_type", [$v__f_web__web_file_type_f], ["int32"], "string", $hostWhere ?? $w85); }
function $f_web__web_file_read($v__f_web__web_file_read_f, $v__f_web__web_file_read_mode, $v__f_web__web_file_read_cb, $hostWhere) { return R.hostCall("web_file_read", [$v__f_web__web_file_read_f, $v__f_web__web_file_read_mode, $v__f_web__web_file_read_cb], ["int32","string","callback:string"], "unit", $hostWhere ?? $w86); }
function $f_web__web_on($v__f_web__web_on_h, $v__f_web__web_on_ty, $v__f_web__web_on_opts, $v__f_web__web_on_cb, $hostWhere) { return R.hostCall("web_on", [$v__f_web__web_on_h, $v__f_web__web_on_ty, $v__f_web__web_on_opts, $v__f_web__web_on_cb], ["int32","string","string","callback:string"], "int32", $hostWhere ?? $w87); }
function $f_web__web_on_delegate($v__f_web__web_on_delegate_h, $v__f_web__web_on_delegate_ty, $v__f_web__web_on_delegate_sel, $v__f_web__web_on_delegate_opts, $v__f_web__web_on_delegate_cb, $hostWhere) { return R.hostCall("web_on_delegate", [$v__f_web__web_on_delegate_h, $v__f_web__web_on_delegate_ty, $v__f_web__web_on_delegate_sel, $v__f_web__web_on_delegate_opts, $v__f_web__web_on_delegate_cb], ["int32","string","string","string","callback:string"], "int32", $hostWhere ?? $w88); }
function $f_web__web_off($v__f_web__web_off_id, $hostWhere) { return R.hostCall("web_off", [$v__f_web__web_off_id], ["int32"], "unit", $hostWhere ?? $w89); }
function $f_web__web_dispatch($v__f_web__web_dispatch_h, $v__f_web__web_dispatch_ty, $v__f_web__web_dispatch_bubbles, $hostWhere) { return R.hostCall("web_dispatch", [$v__f_web__web_dispatch_h, $v__f_web__web_dispatch_ty, $v__f_web__web_dispatch_bubbles], ["int32","string","bool"], "unit", $hostWhere ?? $w90); }
function $f_web__web_ev_str($v__f_web__web_ev_str_p, $hostWhere) { return R.hostCall("web_ev_str", [$v__f_web__web_ev_str_p], ["string"], "string", $hostWhere ?? $w91); }
function $f_web__web_ev_num($v__f_web__web_ev_num_p, $hostWhere) { return R.hostCall("web_ev_num", [$v__f_web__web_ev_num_p], ["string"], "float64", $hostWhere ?? $w92); }
function $f_web__web_ev_bool($v__f_web__web_ev_bool_p, $hostWhere) { return R.hostCall("web_ev_bool", [$v__f_web__web_ev_bool_p], ["string"], "bool", $hostWhere ?? $w93); }
function $f_web__web_ev_target($hostWhere) { return R.hostCall("web_ev_target", [], [], "int32", $hostWhere ?? $w94); }
function $f_web__web_ev_current($hostWhere) { return R.hostCall("web_ev_current", [], [], "int32", $hostWhere ?? $w95); }
function $f_web__web_ev_prevent($hostWhere) { return R.hostCall("web_ev_prevent", [], [], "unit", $hostWhere ?? $w96); }
function $f_web__web_ev_stop($hostWhere) { return R.hostCall("web_ev_stop", [], [], "unit", $hostWhere ?? $w97); }
function $f_web__web_ev_stop_now($hostWhere) { return R.hostCall("web_ev_stop_now", [], [], "unit", $hostWhere ?? $w98); }
function $f_web__web_ev_touch_count($v__f_web__web_ev_touch_count_kind, $hostWhere) { return R.hostCall("web_ev_touch_count", [$v__f_web__web_ev_touch_count_kind], ["int32"], "int32", $hostWhere ?? $w99); }
function $f_web__web_ev_touch($v__f_web__web_ev_touch_kind, $v__f_web__web_ev_touch_i, $v__f_web__web_ev_touch_p, $hostWhere) { return R.hostCall("web_ev_touch", [$v__f_web__web_ev_touch_kind, $v__f_web__web_ev_touch_i, $v__f_web__web_ev_touch_p], ["int32","int32","string"], "float64", $hostWhere ?? $w100); }
function $f_web__web_ev_dt_get($v__f_web__web_ev_dt_get_ty, $hostWhere) { return R.hostCall("web_ev_dt_get", [$v__f_web__web_ev_dt_get_ty], ["string"], "string", $hostWhere ?? $w101); }
function $f_web__web_ev_dt_set($v__f_web__web_ev_dt_set_ty, $v__f_web__web_ev_dt_set_v, $hostWhere) { return R.hostCall("web_ev_dt_set", [$v__f_web__web_ev_dt_set_ty, $v__f_web__web_ev_dt_set_v], ["string","string"], "unit", $hostWhere ?? $w102); }
function $f_web__web_ev_dt_effect($v__f_web__web_ev_dt_effect_e, $hostWhere) { return R.hostCall("web_ev_dt_effect", [$v__f_web__web_ev_dt_effect_e], ["string"], "unit", $hostWhere ?? $w103); }
function $f_web__web_ev_dt_files($hostWhere) { return R.hostCall("web_ev_dt_files", [], [], "int32", $hostWhere ?? $w104); }
function $f_web__web_ev_dt_file($v__f_web__web_ev_dt_file_i, $hostWhere) { return R.hostCall("web_ev_dt_file", [$v__f_web__web_ev_dt_file_i], ["int32"], "int32", $hostWhere ?? $w105); }
function $f_web__web_ev_clip_get($v__f_web__web_ev_clip_get_ty, $hostWhere) { return R.hostCall("web_ev_clip_get", [$v__f_web__web_ev_clip_get_ty], ["string"], "string", $hostWhere ?? $w106); }
function $f_web__web_set_timeout($v__f_web__web_set_timeout_ms, $v__f_web__web_set_timeout_cb, $hostWhere) { return R.hostCall("web_set_timeout", [$v__f_web__web_set_timeout_ms, $v__f_web__web_set_timeout_cb], ["float64","callback:unit"], "int32", $hostWhere ?? $w107); }
function $f_web__web_set_interval($v__f_web__web_set_interval_ms, $v__f_web__web_set_interval_cb, $hostWhere) { return R.hostCall("web_set_interval", [$v__f_web__web_set_interval_ms, $v__f_web__web_set_interval_cb], ["float64","callback:unit"], "int32", $hostWhere ?? $w108); }
function $f_web__web_raf($v__f_web__web_raf_cb, $hostWhere) { return R.hostCall("web_raf", [$v__f_web__web_raf_cb], ["callback:string"], "int32", $hostWhere ?? $w109); }
function $f_web__web_clear_timer($v__f_web__web_clear_timer_id, $hostWhere) { return R.hostCall("web_clear_timer", [$v__f_web__web_clear_timer_id], ["int32"], "unit", $hostWhere ?? $w110); }
function $f_web__web_now($hostWhere) { return R.hostCall("web_now", [], [], "float64", $hostWhere ?? $w111); }
function $f_web__web_epoch_ms($hostWhere) { return R.hostCall("web_epoch_ms", [], [], "float64", $hostWhere ?? $w112); }
function $f_web__web_fetch($v__f_web__web_fetch_method, $v__f_web__web_fetch_url, $v__f_web__web_fetch_headers, $v__f_web__web_fetch_body, $v__f_web__web_fetch_opts, $v__f_web__web_fetch_cb, $hostWhere) { return R.hostCall("web_fetch", [$v__f_web__web_fetch_method, $v__f_web__web_fetch_url, $v__f_web__web_fetch_headers, $v__f_web__web_fetch_body, $v__f_web__web_fetch_opts, $v__f_web__web_fetch_cb], ["string","string","string","string","string","callback:string"], "unit", $hostWhere ?? $w113); }
function $f_web__web_slot_ok($v__f_web__web_slot_ok_id, $hostWhere) { return R.hostCall("web_slot_ok", [$v__f_web__web_slot_ok_id], ["int32"], "bool", $hostWhere ?? $w114); }
function $f_web__web_slot_text($v__f_web__web_slot_text_id, $hostWhere) { return R.hostCall("web_slot_text", [$v__f_web__web_slot_text_id], ["int32"], "string", $hostWhere ?? $w115); }
function $f_web__web_slot_err($v__f_web__web_slot_err_id, $hostWhere) { return R.hostCall("web_slot_err", [$v__f_web__web_slot_err_id], ["int32"], "string", $hostWhere ?? $w116); }
function $f_web__web_slot_num($v__f_web__web_slot_num_id, $hostWhere) { return R.hostCall("web_slot_num", [$v__f_web__web_slot_num_id], ["int32"], "float64", $hostWhere ?? $w117); }
function $f_web__web_slot_field($v__f_web__web_slot_field_id, $v__f_web__web_slot_field_k, $hostWhere) { return R.hostCall("web_slot_field", [$v__f_web__web_slot_field_id, $v__f_web__web_slot_field_k], ["int32","string"], "string", $hostWhere ?? $w118); }
function $f_web__web_slot_free($v__f_web__web_slot_free_id, $hostWhere) { return R.hostCall("web_slot_free", [$v__f_web__web_slot_free_id], ["int32"], "unit", $hostWhere ?? $w119); }
function $f_web__web_ws_open($v__f_web__web_ws_open_url, $v__f_web__web_ws_open_protocols, $hostWhere) { return R.hostCall("web_ws_open", [$v__f_web__web_ws_open_url, $v__f_web__web_ws_open_protocols], ["string","string"], "int32", $hostWhere ?? $w120); }
function $f_web__web_ws_on($v__f_web__web_ws_on_h, $v__f_web__web_ws_on_what, $v__f_web__web_ws_on_cb, $hostWhere) { return R.hostCall("web_ws_on", [$v__f_web__web_ws_on_h, $v__f_web__web_ws_on_what, $v__f_web__web_ws_on_cb], ["int32","string","callback:string"], "unit", $hostWhere ?? $w121); }
function $f_web__web_ws_on0($v__f_web__web_ws_on0_h, $v__f_web__web_ws_on0_what, $v__f_web__web_ws_on0_cb, $hostWhere) { return R.hostCall("web_ws_on0", [$v__f_web__web_ws_on0_h, $v__f_web__web_ws_on0_what, $v__f_web__web_ws_on0_cb], ["int32","string","callback:unit"], "unit", $hostWhere ?? $w122); }
function $f_web__web_ws_send($v__f_web__web_ws_send_h, $v__f_web__web_ws_send_s, $hostWhere) { return R.hostCall("web_ws_send", [$v__f_web__web_ws_send_h, $v__f_web__web_ws_send_s], ["int32","string"], "bool", $hostWhere ?? $w123); }
function $f_web__web_ws_close($v__f_web__web_ws_close_h, $v__f_web__web_ws_close_code, $v__f_web__web_ws_close_reason, $hostWhere) { return R.hostCall("web_ws_close", [$v__f_web__web_ws_close_h, $v__f_web__web_ws_close_code, $v__f_web__web_ws_close_reason], ["int32","int32","string"], "unit", $hostWhere ?? $w124); }
function $f_web__web_ws_state($v__f_web__web_ws_state_h, $hostWhere) { return R.hostCall("web_ws_state", [$v__f_web__web_ws_state_h], ["int32"], "int32", $hostWhere ?? $w125); }
function $f_web__web_storage_get($v__f_web__web_storage_get_k, $v__f_web__web_storage_get_key, $hostWhere) { return R.hostCall("web_storage_get", [$v__f_web__web_storage_get_k, $v__f_web__web_storage_get_key], ["int32","string"], "string", $hostWhere ?? $w126); }
function $f_web__web_storage_has($v__f_web__web_storage_has_k, $v__f_web__web_storage_has_key, $hostWhere) { return R.hostCall("web_storage_has", [$v__f_web__web_storage_has_k, $v__f_web__web_storage_has_key], ["int32","string"], "bool", $hostWhere ?? $w127); }
function $f_web__web_storage_set($v__f_web__web_storage_set_k, $v__f_web__web_storage_set_key, $v__f_web__web_storage_set_v, $hostWhere) { return R.hostCall("web_storage_set", [$v__f_web__web_storage_set_k, $v__f_web__web_storage_set_key, $v__f_web__web_storage_set_v], ["int32","string","string"], "bool", $hostWhere ?? $w128); }
function $f_web__web_storage_remove($v__f_web__web_storage_remove_k, $v__f_web__web_storage_remove_key, $hostWhere) { return R.hostCall("web_storage_remove", [$v__f_web__web_storage_remove_k, $v__f_web__web_storage_remove_key], ["int32","string"], "unit", $hostWhere ?? $w129); }
function $f_web__web_storage_clear($v__f_web__web_storage_clear_k, $hostWhere) { return R.hostCall("web_storage_clear", [$v__f_web__web_storage_clear_k], ["int32"], "unit", $hostWhere ?? $w130); }
function $f_web__web_storage_len($v__f_web__web_storage_len_k, $hostWhere) { return R.hostCall("web_storage_len", [$v__f_web__web_storage_len_k], ["int32"], "int32", $hostWhere ?? $w131); }
function $f_web__web_storage_key($v__f_web__web_storage_key_k, $v__f_web__web_storage_key_i, $hostWhere) { return R.hostCall("web_storage_key", [$v__f_web__web_storage_key_k, $v__f_web__web_storage_key_i], ["int32","int32"], "string", $hostWhere ?? $w132); }
function $f_web__web_cookie_get($hostWhere) { return R.hostCall("web_cookie_get", [], [], "string", $hostWhere ?? $w133); }
function $f_web__web_cookie_set($v__f_web__web_cookie_set_s, $hostWhere) { return R.hostCall("web_cookie_set", [$v__f_web__web_cookie_set_s], ["string"], "unit", $hostWhere ?? $w134); }
function $f_web__web_idb_open($v__f_web__web_idb_open_name, $v__f_web__web_idb_open_store, $v__f_web__web_idb_open_cb, $hostWhere) { return R.hostCall("web_idb_open", [$v__f_web__web_idb_open_name, $v__f_web__web_idb_open_store, $v__f_web__web_idb_open_cb], ["string","string","callback:string"], "unit", $hostWhere ?? $w135); }
function $f_web__web_idb_op($v__f_web__web_idb_op_h, $v__f_web__web_idb_op_op, $v__f_web__web_idb_op_key, $v__f_web__web_idb_op_value, $v__f_web__web_idb_op_cb, $hostWhere) { return R.hostCall("web_idb_op", [$v__f_web__web_idb_op_h, $v__f_web__web_idb_op_op, $v__f_web__web_idb_op_key, $v__f_web__web_idb_op_value, $v__f_web__web_idb_op_cb], ["int32","string","string","string","callback:string"], "unit", $hostWhere ?? $w136); }
function $f_web__web_loc($v__f_web__web_loc_part, $hostWhere) { return R.hostCall("web_loc", [$v__f_web__web_loc_part], ["string"], "string", $hostWhere ?? $w137); }
function $f_web__web_history_push($v__f_web__web_history_push_url, $hostWhere) { return R.hostCall("web_history_push", [$v__f_web__web_history_push_url], ["string"], "bool", $hostWhere ?? $w138); }
function $f_web__web_history_replace($v__f_web__web_history_replace_url, $hostWhere) { return R.hostCall("web_history_replace", [$v__f_web__web_history_replace_url], ["string"], "bool", $hostWhere ?? $w139); }
function $f_web__web_history_go($v__f_web__web_history_go_n, $hostWhere) { return R.hostCall("web_history_go", [$v__f_web__web_history_go_n], ["int32"], "unit", $hostWhere ?? $w140); }
function $f_web__web_history_len($hostWhere) { return R.hostCall("web_history_len", [], [], "int32", $hostWhere ?? $w141); }
function $f_web__web_navigate($v__f_web__web_navigate_url, $hostWhere) { return R.hostCall("web_navigate", [$v__f_web__web_navigate_url], ["string"], "unit", $hostWhere ?? $w142); }
function $f_web__web_reload($hostWhere) { return R.hostCall("web_reload", [], [], "unit", $hostWhere ?? $w143); }
function $f_web__web_url_encode($v__f_web__web_url_encode_s, $hostWhere) { return R.hostCall("web_url_encode", [$v__f_web__web_url_encode_s], ["string"], "string", $hostWhere ?? $w144); }
function $f_web__web_url_decode($v__f_web__web_url_decode_s, $hostWhere) { return R.hostCall("web_url_decode", [$v__f_web__web_url_decode_s], ["string"], "string", $hostWhere ?? $w145); }
function $f_web__web_win_num($v__f_web__web_win_num_p, $hostWhere) { return R.hostCall("web_win_num", [$v__f_web__web_win_num_p], ["string"], "float64", $hostWhere ?? $w146); }
function $f_web__web_scroll_to($v__f_web__web_scroll_to_x, $v__f_web__web_scroll_to_y, $v__f_web__web_scroll_to_smooth, $hostWhere) { return R.hostCall("web_scroll_to", [$v__f_web__web_scroll_to_x, $v__f_web__web_scroll_to_y, $v__f_web__web_scroll_to_smooth], ["float64","float64","bool"], "unit", $hostWhere ?? $w147); }
function $f_web__web_doc_str($v__f_web__web_doc_str_p, $hostWhere) { return R.hostCall("web_doc_str", [$v__f_web__web_doc_str_p], ["string"], "string", $hostWhere ?? $w148); }
function $f_web__web_set_doc_str($v__f_web__web_set_doc_str_p, $v__f_web__web_set_doc_str_v, $hostWhere) { return R.hostCall("web_set_doc_str", [$v__f_web__web_set_doc_str_p, $v__f_web__web_set_doc_str_v], ["string","string"], "unit", $hostWhere ?? $w149); }
function $f_web__web_nav_str($v__f_web__web_nav_str_p, $hostWhere) { return R.hostCall("web_nav_str", [$v__f_web__web_nav_str_p], ["string"], "string", $hostWhere ?? $w150); }
function $f_web__web_nav_bool($v__f_web__web_nav_bool_p, $hostWhere) { return R.hostCall("web_nav_bool", [$v__f_web__web_nav_bool_p], ["string"], "bool", $hostWhere ?? $w151); }
function $f_web__web_alert($v__f_web__web_alert_s, $hostWhere) { return R.hostCall("web_alert", [$v__f_web__web_alert_s], ["string"], "unit", $hostWhere ?? $w152); }
function $f_web__web_confirm($v__f_web__web_confirm_s, $hostWhere) { return R.hostCall("web_confirm", [$v__f_web__web_confirm_s], ["string"], "bool", $hostWhere ?? $w153); }
function $f_web__web_prompt($v__f_web__web_prompt_s, $v__f_web__web_prompt_d, $hostWhere) { return R.hostCall("web_prompt", [$v__f_web__web_prompt_s, $v__f_web__web_prompt_d], ["string","string"], "string", $hostWhere ?? $w154); }
function $f_web__web_console($v__f_web__web_console_level, $v__f_web__web_console_s, $hostWhere) { return R.hostCall("web_console", [$v__f_web__web_console_level, $v__f_web__web_console_s], ["string","string"], "unit", $hostWhere ?? $w155); }
function $f_web__web_mq_matches($v__f_web__web_mq_matches_q, $hostWhere) { return R.hostCall("web_mq_matches", [$v__f_web__web_mq_matches_q], ["string"], "bool", $hostWhere ?? $w156); }
function $f_web__web_mq_on($v__f_web__web_mq_on_q, $v__f_web__web_mq_on_cb, $hostWhere) { return R.hostCall("web_mq_on", [$v__f_web__web_mq_on_q, $v__f_web__web_mq_on_cb], ["string","callback:string"], "int32", $hostWhere ?? $w157); }
function $f_web__web_clip_write($v__f_web__web_clip_write_text, $v__f_web__web_clip_write_cb, $hostWhere) { return R.hostCall("web_clip_write", [$v__f_web__web_clip_write_text, $v__f_web__web_clip_write_cb], ["string","callback:string"], "unit", $hostWhere ?? $w158); }
function $f_web__web_clip_read($v__f_web__web_clip_read_cb, $hostWhere) { return R.hostCall("web_clip_read", [$v__f_web__web_clip_read_cb], ["callback:string"], "unit", $hostWhere ?? $w159); }
function $f_web__web_download($v__f_web__web_download_name, $v__f_web__web_download_mime, $v__f_web__web_download_data, $v__f_web__web_download_b64, $hostWhere) { return R.hostCall("web_download", [$v__f_web__web_download_name, $v__f_web__web_download_mime, $v__f_web__web_download_data, $v__f_web__web_download_b64], ["string","string","string","bool"], "unit", $hostWhere ?? $w160); }
function $f_web__web_observe($v__f_web__web_observe_kind, $v__f_web__web_observe_h, $v__f_web__web_observe_opts, $v__f_web__web_observe_cb, $hostWhere) { return R.hostCall("web_observe", [$v__f_web__web_observe_kind, $v__f_web__web_observe_h, $v__f_web__web_observe_opts, $v__f_web__web_observe_cb], ["string","int32","string","callback:string"], "int32", $hostWhere ?? $w161); }
function $f_web__web_observer_stop($v__f_web__web_observer_stop_id, $hostWhere) { return R.hostCall("web_observer_stop", [$v__f_web__web_observer_stop_id], ["int32"], "unit", $hostWhere ?? $w162); }
function $f_web__web_blob_url($v__f_web__web_blob_url_mime, $v__f_web__web_blob_url_data, $hostWhere) { return R.hostCall("web_blob_url", [$v__f_web__web_blob_url_mime, $v__f_web__web_blob_url_data], ["string","string"], "string", $hostWhere ?? $w163); }
function $f_web__web_blob_revoke($v__f_web__web_blob_revoke_url, $hostWhere) { return R.hostCall("web_blob_revoke", [$v__f_web__web_blob_revoke_url], ["string"], "unit", $hostWhere ?? $w164); }
function $f_web__web_audio_new($v__f_web__web_audio_new_url, $hostWhere) { return R.hostCall("web_audio_new", [$v__f_web__web_audio_new_url], ["string"], "int32", $hostWhere ?? $w165); }
function $f_web__web_audio_play($v__f_web__web_audio_play_h, $v__f_web__web_audio_play_cb, $hostWhere) { return R.hostCall("web_audio_play", [$v__f_web__web_audio_play_h, $v__f_web__web_audio_play_cb], ["int32","callback:string"], "unit", $hostWhere ?? $w166); }
function $f_web__web_tone($v__f_web__web_tone_freq, $v__f_web__web_tone_ms, $v__f_web__web_tone_vol, $hostWhere) { return R.hostCall("web_tone", [$v__f_web__web_tone_freq, $v__f_web__web_tone_ms, $v__f_web__web_tone_vol], ["float64","float64","float64"], "bool", $hostWhere ?? $w167); }
function $f_web__sub($v__f_web__sub_s, $v__f_web__sub_a, $v__f_web__sub_b, $v__f_web__sub_fallback) {
  if (++R.calls.depth > 10000) R.stackTrap($w170);
  R.calls.last = $w170;
  try {
    {
      const $match1 = R.deref(R.strCall("string::slice", [$v__f_web__sub_s, $v__f_web__sub_a, $v__f_web__sub_b], $w168));
      if (($match1.tag === "Ok" && true)) {
        const $v_1_t_2 = R.clone($match1.vals[0]);
          return $v_1_t_2;
      }
      else if (($match1.tag === "Err" && true)) {
        const $v_1_e_3 = R.clone($match1.vals[0]);
          return $v__f_web__sub_fallback;
      }
      else { R.trap('internal', 'match fell through', $w169); }
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__arr_len($v__f_web__arr_len_v) {
  if (++R.calls.depth > 10000) R.stackTrap($w174);
  R.calls.last = $w174;
  try {
    {
      const $match1 = R.deref(R.jsonCall("json::array_len", [R.coreCall("core::clone", [$v__f_web__arr_len_v], $w171)], $w172));
      if (($match1.tag === "Ok" && true)) {
        const $v_1_k_4 = R.clone($match1.vals[0]);
          return $v_1_k_4;
      }
      else if (($match1.tag === "Err" && true)) {
        const $v_1_e_5 = R.clone($match1.vals[0]);
          return 0n;
      }
      else { R.trap('internal', 'match fell through', $w173); }
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__str_at($v__f_web__str_at_v, $v__f_web__str_at_i) {
  if (++R.calls.depth > 10000) R.stackTrap($w179);
  R.calls.last = $w179;
  try {
    {
      const $match1 = R.deref(R.jsonCall("json::at", [R.ref(() => $v__f_web__str_at_v, ($x) => { $v__f_web__str_at_v = $x; }), $v__f_web__str_at_i], $w175));
      if (($match1 !== null && true)) {
        const $v_1_x_6 = R.clone($match1);
          {
            const $match1 = R.deref(R.jsonCall("json::as_string", [R.ref(() => $v_1_x_6, ($x) => { $v_1_x_6 = $x; })], $w176));
            if (($match1.tag === "Ok" && true)) {
              const $v_2_s_7 = R.clone($match1.vals[0]);
                return $v_2_s_7;
            }
            else if (($match1.tag === "Err" && true)) {
              const $v_2_e_8 = R.clone($match1.vals[0]);
                return "";
            }
            else { R.trap('internal', 'match fell through', $w177); }
          }
      }
      else if (R.deepEq(null, $match1)) {
          return "";
      }
      else { R.trap('internal', 'match fell through', $w178); }
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__to_i32($v__f_web__to_i32_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w183);
  R.calls.last = $w183;
  try {
    {
      const $match1 = R.deref(R.strCall("string::parse_int", [$v__f_web__to_i32_s], $w180));
      if (($match1.tag === "Ok" && true)) {
        const $v_1_n_9 = R.clone($match1.vals[0]);
          return R.fit($v_1_n_9, "int32", $w181);
      }
      else if (($match1.tag === "Err" && true)) {
        const $v_1_e_10 = R.clone($match1.vals[0]);
          return -1n;
      }
      else { R.trap('internal', 'match fell through', $w182); }
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__to_f64($v__f_web__to_f64_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w186);
  R.calls.last = $w186;
  try {
    {
      const $match1 = R.deref(R.strCall("string::parse_float", [$v__f_web__to_f64_s], $w184));
      if (($match1.tag === "Ok" && true)) {
        const $v_1_n_11 = R.clone($match1.vals[0]);
          return $v_1_n_11;
      }
      else if (($match1.tag === "Err" && true)) {
        const $v_1_e_12 = R.clone($match1.vals[0]);
          return 0;
      }
      else { R.trap('internal', 'match fell through', $w185); }
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__escape_html($v__f_web__escape_html_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w192);
  R.calls.last = $w192;
  try {
    let $v_1_t_13 = R.strCall("string::replace_all", [$v__f_web__escape_html_s, "&", "&amp;"], $w187);
    $v_1_t_13 = R.strCall("string::replace_all", [$v_1_t_13, "<", "&lt;"], $w188);
    $v_1_t_13 = R.strCall("string::replace_all", [$v_1_t_13, ">", "&gt;"], $w189);
    $v_1_t_13 = R.strCall("string::replace_all", [$v_1_t_13, "\"", "&quot;"], $w190);
    $v_1_t_13 = R.strCall("string::replace_all", [$v_1_t_13, "'", "&#39;"], $w191);
    return $v_1_t_13;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__url_encode($v__f_web__url_encode_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w194);
  R.calls.last = $w194;
  try {
    return $f_web__web_url_encode($v__f_web__url_encode_s, $w193);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__url_decode($v__f_web__url_decode_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w196);
  R.calls.last = $w196;
  try {
    return $f_web__web_url_decode($v__f_web__url_decode_s, $w195);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__opt_node($v__f_web__opt_node_h) {
  if (++R.calls.depth > 10000) R.stackTrap($w197);
  R.calls.last = $w197;
  try {
    if (($v__f_web__opt_node_h < 0n)) {
        return null;
    }
    return R.struct("web::Node", { h: $v__f_web__opt_node_h });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__nodes_of($v__f_web__nodes_of_csv) {
  if (++R.calls.depth > 10000) R.stackTrap($w200);
  R.calls.last = $w200;
  try {
    let $v_1_out_14 = R.vec_new();
    if (R.strCall("string::is_empty", [$v__f_web__nodes_of_csv], $w198)) {
        return $v_1_out_14;
    }
    {
      const $it1 = R.deref(R.strCall("string::split", [$v__f_web__nodes_of_csv, ","], $w199)).$vec.slice();
      for (const $el2 of $it1) {
        const $v_1_part_15 = R.clone($el2);
      R.vec_push(R.ref(() => $v_1_out_14, ($x) => { $v_1_out_14 = $x; }), R.struct("web::Node", { h: $f_web__to_i32($v_1_part_15) }));
      }
    }
    return $v_1_out_14;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__root() {
  if (++R.calls.depth > 10000) R.stackTrap($w201);
  R.calls.last = $w201;
  try {
    return R.struct("web::Node", { h: 0n });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__document() {
  if (++R.calls.depth > 10000) R.stackTrap($w202);
  R.calls.last = $w202;
  try {
    return R.struct("web::Node", { h: 1n });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__window() {
  if (++R.calls.depth > 10000) R.stackTrap($w203);
  R.calls.last = $w203;
  try {
    return R.struct("web::Node", { h: 2n });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__body() {
  if (++R.calls.depth > 10000) R.stackTrap($w204);
  R.calls.last = $w204;
  try {
    return R.struct("web::Node", { h: 3n });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__head() {
  if (++R.calls.depth > 10000) R.stackTrap($w205);
  R.calls.last = $w205;
  try {
    return R.struct("web::Node", { h: 4n });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__query($v__f_web__query_sel) {
  if (++R.calls.depth > 10000) R.stackTrap($w207);
  R.calls.last = $w207;
  try {
    return $f_web__opt_node($f_web__web_query(1n, $v__f_web__query_sel, $w206));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__query_all($v__f_web__query_all_sel) {
  if (++R.calls.depth > 10000) R.stackTrap($w209);
  R.calls.last = $w209;
  try {
    return $f_web__nodes_of($f_web__web_query_all(1n, $v__f_web__query_all_sel, $w208));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__by_id($v__f_web__by_id_id) {
  if (++R.calls.depth > 10000) R.stackTrap($w211);
  R.calls.last = $w211;
  try {
    return $f_web__opt_node($f_web__web_by_id($v__f_web__by_id_id, $w210));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__create($v__f_web__create_tag) {
  if (++R.calls.depth > 10000) R.stackTrap($w213);
  R.calls.last = $w213;
  try {
    return R.struct("web::Node", { h: $f_web__web_create($v__f_web__create_tag, $w212) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__create_ns($v__f_web__create_ns_ns, $v__f_web__create_ns_tag) {
  if (++R.calls.depth > 10000) R.stackTrap($w215);
  R.calls.last = $w215;
  try {
    return R.struct("web::Node", { h: $f_web__web_create_ns($v__f_web__create_ns_ns, $v__f_web__create_ns_tag, $w214) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__text_node($v__f_web__text_node_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w217);
  R.calls.last = $w217;
  try {
    return R.struct("web::Node", { h: $f_web__web_create_text($v__f_web__text_node_s, $w216) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__pairs_of($v__f_web__pairs_of_json_text) {
  if (++R.calls.depth > 10000) R.stackTrap($w223);
  R.calls.last = $w223;
  try {
    let $v_1_out_16 = R.vec_new();
    {
      const $match1 = R.deref(R.jsonCall("json::parse", [$v__f_web__pairs_of_json_text], $w218));
      if (($match1.tag === "Err" && true)) {
        const $v_1_e_17 = R.clone($match1.vals[0]);
          return $v_1_out_16;
      }
      else if (($match1.tag === "Ok" && true)) {
        const $v_1_v_18 = R.clone($match1.vals[0]);
          let $v_2_n_19 = $f_web__arr_len(R.ref(() => $v_1_v_18, ($x) => { $v_1_v_18 = $x; }));
          let $v_2_i_20 = 0n;
          while (($v_2_i_20 < $v_2_n_19)) {
            {
              const $match1 = R.deref(R.jsonCall("json::at", [R.coreCall("core::clone", [R.ref(() => $v_1_v_18, ($x) => { $v_1_v_18 = $x; })], $w219), $v_2_i_20], $w220));
              if (($match1 !== null && true)) {
                const $v_2_item_21 = R.clone($match1);
                  R.vec_push(R.ref(() => $v_1_out_16, ($x) => { $v_1_out_16 = $x; }), R.tuple([$f_web__str_at(R.coreCall("core::clone", [R.ref(() => $v_2_item_21, ($x) => { $v_2_item_21 = $x; })], $w221), 0n), $f_web__str_at($v_2_item_21, 1n)]));
              }
              else if (R.deepEq(null, $match1)) {
              }
            }
            $v_2_i_20 = R.addB($v_2_i_20, 1n, 0n, 18446744073709551615n, "uint64", $w222);
          }
      }
    }
    return $v_1_out_16;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__on($v__f_web__on_n, $v__f_web__on_kind, $v__f_web__on_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w227);
  R.calls.last = $w227;
  try {
    return R.struct("web::Listener", { id: $f_web__web_on(R.readField($v__f_web__on_n, "h", $w224), $v__f_web__on_kind, "", ($v_2_k_22) => {
  R.enterCall($w225);
  const $j1 = R.jenter();
  try {
      ($v__f_web__on_f)(R.clone(R.struct("web::Event", { kind: $v_2_k_22 })));
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w226) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__on_opts($v__f_web__on_opts_n, $v__f_web__on_opts_kind, $v__f_web__on_opts_opts, $v__f_web__on_opts_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w231);
  R.calls.last = $w231;
  try {
    return R.struct("web::Listener", { id: $f_web__web_on(R.readField($v__f_web__on_opts_n, "h", $w228), $v__f_web__on_opts_kind, $v__f_web__on_opts_opts, ($v_2_k_23) => {
  R.enterCall($w229);
  const $j1 = R.jenter();
  try {
      ($v__f_web__on_opts_f)(R.clone(R.struct("web::Event", { kind: $v_2_k_23 })));
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w230) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__delegate($v__f_web__delegate_root_node, $v__f_web__delegate_kind, $v__f_web__delegate_selector, $v__f_web__delegate_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w235);
  R.calls.last = $w235;
  try {
    return R.struct("web::Listener", { id: $f_web__web_on_delegate(R.readField($v__f_web__delegate_root_node, "h", $w232), $v__f_web__delegate_kind, $v__f_web__delegate_selector, "", ($v_2_k_24) => {
  R.enterCall($w233);
  const $j1 = R.jenter();
  try {
      ($v__f_web__delegate_f)(R.clone(R.struct("web::Event", { kind: $v_2_k_24 })));
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w234) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__dispatch($v__f_web__dispatch_n, $v__f_web__dispatch_kind, $v__f_web__dispatch_bubbles) {
  if (++R.calls.depth > 10000) R.stackTrap($w238);
  R.calls.last = $w238;
  try {
    $f_web__web_dispatch(R.readField($v__f_web__dispatch_n, "h", $w236), $v__f_web__dispatch_kind, $v__f_web__dispatch_bubbles, $w237);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__set_timeout($v__f_web__set_timeout_ms, $v__f_web__set_timeout_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w240);
  R.calls.last = $w240;
  try {
    return R.struct("web::Timer", { id: $f_web__web_set_timeout($v__f_web__set_timeout_ms, $v__f_web__set_timeout_f, $w239) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__set_interval($v__f_web__set_interval_ms, $v__f_web__set_interval_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w242);
  R.calls.last = $w242;
  try {
    return R.struct("web::Timer", { id: $f_web__web_set_interval($v__f_web__set_interval_ms, $v__f_web__set_interval_f, $w241) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__request_animation_frame($v__f_web__request_animation_frame_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w245);
  R.calls.last = $w245;
  try {
    return R.struct("web::Timer", { id: $f_web__web_raf(($v_2_s_25) => {
  R.enterCall($w243);
  const $j1 = R.jenter();
  try {
      ($v__f_web__request_animation_frame_f)($f_web__to_f64($v_2_s_25));
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w244) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__now() {
  if (++R.calls.depth > 10000) R.stackTrap($w247);
  R.calls.last = $w247;
  try {
    return $f_web__web_now($w246);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__epoch_ms() {
  if (++R.calls.depth > 10000) R.stackTrap($w249);
  R.calls.last = $w249;
  try {
    return $f_web__web_epoch_ms($w248);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__request($v__f_web__request_method, $v__f_web__request_url) {
  if (++R.calls.depth > 10000) R.stackTrap($w250);
  R.calls.last = $w250;
  try {
    return R.struct("web::Request", { method: $v__f_web__request_method, url: $v__f_web__request_url, headers: "", body: "", opts: "" });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__get($v__f_web__get_url) {
  if (++R.calls.depth > 10000) R.stackTrap($w251);
  R.calls.last = $w251;
  try {
    return $f_web__request("GET", $v__f_web__get_url);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__post($v__f_web__post_url, $v__f_web__post_body) {
  if (++R.calls.depth > 10000) R.stackTrap($w252);
  R.calls.last = $w252;
  try {
    return $m_web__Request_with_body(R.clone($f_web__request("POST", $v__f_web__post_url)), $v__f_web__post_body);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__post_json($v__f_web__post_json_url, $v__f_web__post_json_json_text) {
  if (++R.calls.depth > 10000) R.stackTrap($w253);
  R.calls.last = $w253;
  try {
    return $m_web__Request_with_header(R.clone($m_web__Request_with_body(R.clone($f_web__request("POST", $v__f_web__post_json_url)), $v__f_web__post_json_json_text)), "content-type", "application/json");
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__ws_open($v__f_web__ws_open_url) {
  if (++R.calls.depth > 10000) R.stackTrap($w255);
  R.calls.last = $w255;
  try {
    return R.struct("web::Socket", { h: $f_web__web_ws_open($v__f_web__ws_open_url, "", $w254) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__ws_open_with($v__f_web__ws_open_with_url, $v__f_web__ws_open_with_protocols) {
  if (++R.calls.depth > 10000) R.stackTrap($w257);
  R.calls.last = $w257;
  try {
    return R.struct("web::Socket", { h: $f_web__web_ws_open($v__f_web__ws_open_with_url, $v__f_web__ws_open_with_protocols, $w256) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__local_storage() {
  if (++R.calls.depth > 10000) R.stackTrap($w258);
  R.calls.last = $w258;
  try {
    return R.struct("web::Storage", { kind: 0n });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__session_storage() {
  if (++R.calls.depth > 10000) R.stackTrap($w259);
  R.calls.last = $w259;
  try {
    return R.struct("web::Storage", { kind: 1n });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__cookies() {
  if (++R.calls.depth > 10000) R.stackTrap($w261);
  R.calls.last = $w261;
  try {
    return $f_web__web_cookie_get($w260);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__set_cookie($v__f_web__set_cookie_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w263);
  R.calls.last = $w263;
  try {
    $f_web__web_cookie_set($v__f_web__set_cookie_s, $w262);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__idb_open($v__f_web__idb_open_name, $v__f_web__idb_open_store, $v__f_web__idb_open_done) {
  if (++R.calls.depth > 10000) R.stackTrap($w273);
  R.calls.last = $w273;
  try {
    $f_web__web_idb_open($v__f_web__idb_open_name, $v__f_web__idb_open_store, ($v_2_sid_26) => {
  R.enterCall($w271);
  const $j1 = R.jenter();
  try {
      let $v_2_id_27 = $f_web__to_i32($v_2_sid_26);
      if ($f_web__web_slot_ok($v_2_id_27, $w264)) {
          let $v_3_h_28 = R.castFloatToInt($f_web__web_slot_num($v_2_id_27, $w265), "int32", $w266);
          $f_web__web_slot_free($v_2_id_27, $w267);
          ($v__f_web__idb_open_done)(R.clone(R.variant("Result<web::Db>", "Ok", [R.clone(R.struct("web::Db", { h: $v_3_h_28 }))], $w268)));
      } else {
          let $v_3_m_29 = $f_web__web_slot_err($v_2_id_27, $w269);
          $f_web__web_slot_free($v_2_id_27, $w270);
          ($v__f_web__idb_open_done)(R.clone($f_web__fail_web__Db_("web::storage", $v_3_m_29)));
      }
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w272);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__idb_run($v__f_web__idb_run_h, $v__f_web__idb_run_op, $v__f_web__idb_run_key, $v__f_web__idb_run_value, $v__f_web__idb_run_done) {
  if (++R.calls.depth > 10000) R.stackTrap($w288);
  R.calls.last = $w288;
  try {
    $f_web__web_idb_op($v__f_web__idb_run_h, $v__f_web__idb_run_op, $v__f_web__idb_run_key, $v__f_web__idb_run_value, ($v_2_sid_30) => {
  R.enterCall($w286);
  const $j1 = R.jenter();
  try {
      let $v_2_id_31 = $f_web__to_i32($v_2_sid_30);
      if ($f_web__web_slot_ok($v_2_id_31, $w274)) {
          let $v_3_found_32 = $f_web__web_slot_field($v_2_id_31, "found", $w275);
          let $v_3_t_33 = $f_web__web_slot_text($v_2_id_31, $w276);
          let $v_3_n_34 = R.castFloatToInt($f_web__web_slot_num($v_2_id_31, $w277), "int64", $w278);
          $f_web__web_slot_free($v_2_id_31, $w279);
          if (R.deepEq($v__f_web__idb_run_op, "get")) {
              if (R.deepEq($v_3_found_32, "1")) {
                  ($v__f_web__idb_run_done)(R.clone(R.variant("Result<string>", "Ok", [("1" + $v_3_t_33)], $w280)));
              } else {
                  ($v__f_web__idb_run_done)(R.clone(R.variant("Result<string>", "Ok", ["0"], $w281)));
              }
          } else {
            if (R.deepEq($v__f_web__idb_run_op, "count")) {
                ($v__f_web__idb_run_done)(R.clone(R.variant("Result<string>", "Ok", [R.to_string($v_3_n_34)], $w282)));
            } else {
                ($v__f_web__idb_run_done)(R.clone(R.variant("Result<string>", "Ok", [$v_3_t_33], $w283)));
            }
          }
      } else {
          let $v_3_m_35 = $f_web__web_slot_err($v_2_id_31, $w284);
          $f_web__web_slot_free($v_2_id_31, $w285);
          ($v__f_web__idb_run_done)(R.clone($f_web__fail_string_("web::storage", $v_3_m_35)));
      }
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w287);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__url() {
  if (++R.calls.depth > 10000) R.stackTrap($w290);
  R.calls.last = $w290;
  try {
    return $f_web__web_loc("href", $w289);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__origin() {
  if (++R.calls.depth > 10000) R.stackTrap($w292);
  R.calls.last = $w292;
  try {
    return $f_web__web_loc("origin", $w291);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__pathname() {
  if (++R.calls.depth > 10000) R.stackTrap($w294);
  R.calls.last = $w294;
  try {
    return $f_web__web_loc("pathname", $w293);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__search() {
  if (++R.calls.depth > 10000) R.stackTrap($w296);
  R.calls.last = $w296;
  try {
    return $f_web__web_loc("search", $w295);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__hash() {
  if (++R.calls.depth > 10000) R.stackTrap($w298);
  R.calls.last = $w298;
  try {
    return $f_web__web_loc("hash", $w297);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__location_port() {
  if (++R.calls.depth > 10000) R.stackTrap($w300);
  R.calls.last = $w300;
  try {
    return $f_web__web_loc("port", $w299);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__hostname() {
  if (++R.calls.depth > 10000) R.stackTrap($w302);
  R.calls.last = $w302;
  try {
    return $f_web__web_loc("hostname", $w301);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__protocol() {
  if (++R.calls.depth > 10000) R.stackTrap($w304);
  R.calls.last = $w304;
  try {
    return $f_web__web_loc("protocol", $w303);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__push_state($v__f_web__push_state_u) {
  if (++R.calls.depth > 10000) R.stackTrap($w306);
  R.calls.last = $w306;
  try {
    return $f_web__web_history_push($v__f_web__push_state_u, $w305);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__replace_state($v__f_web__replace_state_u) {
  if (++R.calls.depth > 10000) R.stackTrap($w308);
  R.calls.last = $w308;
  try {
    return $f_web__web_history_replace($v__f_web__replace_state_u, $w307);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__back() {
  if (++R.calls.depth > 10000) R.stackTrap($w310);
  R.calls.last = $w310;
  try {
    $f_web__web_history_go(-1n, $w309);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__forward() {
  if (++R.calls.depth > 10000) R.stackTrap($w312);
  R.calls.last = $w312;
  try {
    $f_web__web_history_go(1n, $w311);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__history_go($v__f_web__history_go_n) {
  if (++R.calls.depth > 10000) R.stackTrap($w314);
  R.calls.last = $w314;
  try {
    $f_web__web_history_go($v__f_web__history_go_n, $w313);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__history_length() {
  if (++R.calls.depth > 10000) R.stackTrap($w316);
  R.calls.last = $w316;
  try {
    return $f_web__web_history_len($w315);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__navigate_away($v__f_web__navigate_away_u) {
  if (++R.calls.depth > 10000) R.stackTrap($w318);
  R.calls.last = $w318;
  try {
    $f_web__web_navigate($v__f_web__navigate_away_u, $w317);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__reload() {
  if (++R.calls.depth > 10000) R.stackTrap($w320);
  R.calls.last = $w320;
  try {
    $f_web__web_reload($w319);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__parse_query($v__f_web__parse_query_q) {
  if (++R.calls.depth > 10000) R.stackTrap($w332);
  R.calls.last = $w332;
  try {
    let $v_1_out_36 = R.vec_new();
    let $v_1_s_37 = $v__f_web__parse_query_q;
    if (R.strCall("string::starts_with", [$v_1_s_37, "?"], $w321)) {
        $v_1_s_37 = $f_web__sub($v_1_s_37, 1n, R.strCall("string::char_len", [$v_1_s_37], $w322), "");
    }
    if (R.strCall("string::is_empty", [$v_1_s_37], $w323)) {
        return $v_1_out_36;
    }
    {
      const $it1 = R.deref(R.strCall("string::split", [$v_1_s_37, "&"], $w324)).$vec.slice();
      for (const $el2 of $it1) {
        const $v_1_part_38 = R.clone($el2);
      if (R.strCall("string::is_empty", [$v_1_part_38], $w325)) {
          continue;
      }
      {
        const $match3 = R.deref(R.strCall("string::find", [$v_1_part_38, "="], $w326));
        if (($match3 !== null && true)) {
          const $v_1_i_39 = R.clone($match3);
            let $v_2_k_40 = $f_web__sub($v_1_part_38, 0n, $v_1_i_39, "");
            let $v_2_v_41 = $f_web__sub($v_1_part_38, R.addB($v_1_i_39, 1n, 0n, 18446744073709551615n, "uint64", $w327), R.strCall("string::char_len", [$v_1_part_38], $w328), "");
            R.vec_push(R.ref(() => $v_1_out_36, ($x) => { $v_1_out_36 = $x; }), R.tuple([$f_web__web_url_decode($v_2_k_40, $w329), $f_web__web_url_decode($v_2_v_41, $w330)]));
        }
        else if (R.deepEq(null, $match3)) {
            R.vec_push(R.ref(() => $v_1_out_36, ($x) => { $v_1_out_36 = $x; }), R.tuple([$f_web__web_url_decode($v_1_part_38, $w331), ""]));
        }
      }
      }
    }
    return $v_1_out_36;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__build_query($v__f_web__build_query_pairs) {
  if (++R.calls.depth > 10000) R.stackTrap($w336);
  R.calls.last = $w336;
  try {
    let $v_1_parts_42 = R.vec_new();
    {
      const $it1 = R.deref($v__f_web__build_query_pairs).$vec.slice();
      for (const $el2 of $it1) {
        const $v_1_p_43 = R.clone($el2);
      R.vec_push(R.ref(() => $v_1_parts_42, ($x) => { $v_1_parts_42 = $x; }), (($f_web__web_url_encode($v_1_p_43.$t[0], $w333) + "=") + $f_web__web_url_encode($v_1_p_43.$t[1], $w334)));
      }
    }
    return R.strCall("string::join", [R.ref(() => $v_1_parts_42, ($x) => { $v_1_parts_42 = $x; }), "&"], $w335);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__segments($v__f_web__segments_path) {
  if (++R.calls.depth > 10000) R.stackTrap($w339);
  R.calls.last = $w339;
  try {
    let $v_1_out_44 = R.vec_new();
    {
      const $it1 = R.deref(R.strCall("string::split", [$v__f_web__segments_path, "/"], $w337)).$vec.slice();
      for (const $el2 of $it1) {
        const $v_1_s_45 = R.clone($el2);
      if (!(R.strCall("string::is_empty", [$v_1_s_45], $w338))) {
          R.vec_push(R.ref(() => $v_1_out_44, ($x) => { $v_1_out_44 = $x; }), $v_1_s_45);
      }
      }
    }
    return $v_1_out_44;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__match_pattern($v__f_web__match_pattern_pattern, $v__f_web__match_pattern_path) {
  if (++R.calls.depth > 10000) R.stackTrap($w350);
  R.calls.last = $w350;
  try {
    let $v_1_ps_46 = $f_web__segments($v__f_web__match_pattern_pattern);
    let $v_1_xs_47 = $f_web__segments($v__f_web__match_pattern_path);
    let $v_1_names_48 = R.vec_new();
    let $v_1_values_49 = R.vec_new();
    let $v_1_i_50 = 0n;
    while (($v_1_i_50 < R.vec_len(R.ref(() => $v_1_ps_46, ($x) => { $v_1_ps_46 = $x; })))) {
      let $v_1_p_51 = R.indexGet($v_1_ps_46, $v_1_i_50, $w340);
      if (R.deepEq($v_1_p_51, "*")) {
          let $v_2_rest_52 = R.vec_new();
          let $v_2_j_53 = $v_1_i_50;
          while (($v_2_j_53 < R.vec_len(R.ref(() => $v_1_xs_47, ($x) => { $v_1_xs_47 = $x; })))) {
            R.vec_push(R.ref(() => $v_2_rest_52, ($x) => { $v_2_rest_52 = $x; }), R.indexGet($v_1_xs_47, $v_2_j_53, $w341));
            $v_2_j_53 = R.addB($v_2_j_53, 1n, 0n, 18446744073709551615n, "uint64", $w342);
          }
          R.vec_push(R.ref(() => $v_1_names_48, ($x) => { $v_1_names_48 = $x; }), "*");
          R.vec_push(R.ref(() => $v_1_values_49, ($x) => { $v_1_values_49 = $x; }), R.strCall("string::join", [R.ref(() => $v_2_rest_52, ($x) => { $v_2_rest_52 = $x; }), "/"], $w343));
          return R.tuple([$v_1_names_48, $v_1_values_49]);
      }
      if (($v_1_i_50 >= R.vec_len(R.ref(() => $v_1_xs_47, ($x) => { $v_1_xs_47 = $x; })))) {
          return null;
      }
      if (R.strCall("string::starts_with", [$v_1_p_51, ":"], $w344)) {
          R.vec_push(R.ref(() => $v_1_names_48, ($x) => { $v_1_names_48 = $x; }), $f_web__sub($v_1_p_51, 1n, R.strCall("string::char_len", [$v_1_p_51], $w345), ""));
          R.vec_push(R.ref(() => $v_1_values_49, ($x) => { $v_1_values_49 = $x; }), $f_web__web_url_decode(R.indexGet($v_1_xs_47, $v_1_i_50, $w346), $w347));
      } else {
        if (!R.deepEq($v_1_p_51, R.indexGet($v_1_xs_47, $v_1_i_50, $w348))) {
            return null;
        }
      }
      $v_1_i_50 = R.addB($v_1_i_50, 1n, 0n, 18446744073709551615n, "uint64", $w349);
    }
    if (!R.deepEq(R.vec_len(R.ref(() => $v_1_xs_47, ($x) => { $v_1_xs_47 = $x; })), R.vec_len(R.ref(() => $v_1_ps_46, ($x) => { $v_1_ps_46 = $x; })))) {
        return null;
    }
    return R.tuple([$v_1_names_48, $v_1_values_49]);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__router() {
  if (++R.calls.depth > 10000) R.stackTrap($w352);
  R.calls.last = $w352;
  try {
    return R.struct("web::Router", { patterns: R.vec_new(), handlers: R.vec_new(), missing: ($v_2_r_54) => {
  R.enterCall($w351);
  const $j1 = R.jenter();
  try {

  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, hash_mode: false });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__hash_router() {
  if (++R.calls.depth > 10000) R.stackTrap($w354);
  R.calls.last = $w354;
  try {
    return R.struct("web::Router", { patterns: R.vec_new(), handlers: R.vec_new(), missing: ($v_2_r_55) => {
  R.enterCall($w353);
  const $j1 = R.jenter();
  try {

  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, hash_mode: true });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__navigate($v__f_web__navigate_path) {
  if (++R.calls.depth > 10000) R.stackTrap($w357);
  R.calls.last = $w357;
  try {
    if (!($f_web__web_history_push($v__f_web__navigate_path, $w355))) {
        $f_web__web_set_hash_path($v__f_web__navigate_path);
    }
    $f_web__web_dispatch(2n, "ruu-route", false, $w356);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__web_set_hash_path($v__f_web__web_set_hash_path_path) {
  if (++R.calls.depth > 10000) R.stackTrap($w362);
  R.calls.last = $w362;
  try {
    $f_web__web_history_replace(((($f_web__web_loc("pathname", $w358) + $f_web__web_loc("search", $w359)) + "#") + $v__f_web__web_set_hash_path_path), $w360);
    $f_web__web_dispatch(2n, "ruu-route", false, $w361);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__navigate_hash($v__f_web__navigate_hash_path) {
  if (++R.calls.depth > 10000) R.stackTrap($w365);
  R.calls.last = $w365;
  try {
    $f_web__web_history_push(("#" + $v__f_web__navigate_hash_path), $w363);
    $f_web__web_dispatch(2n, "ruu-route", false, $w364);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__width() {
  if (++R.calls.depth > 10000) R.stackTrap($w367);
  R.calls.last = $w367;
  try {
    return $f_web__web_win_num("innerWidth", $w366);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__height() {
  if (++R.calls.depth > 10000) R.stackTrap($w369);
  R.calls.last = $w369;
  try {
    return $f_web__web_win_num("innerHeight", $w368);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__scroll_x() {
  if (++R.calls.depth > 10000) R.stackTrap($w371);
  R.calls.last = $w371;
  try {
    return $f_web__web_win_num("scrollX", $w370);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__scroll_y() {
  if (++R.calls.depth > 10000) R.stackTrap($w373);
  R.calls.last = $w373;
  try {
    return $f_web__web_win_num("scrollY", $w372);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__pixel_ratio() {
  if (++R.calls.depth > 10000) R.stackTrap($w375);
  R.calls.last = $w375;
  try {
    return $f_web__web_win_num("devicePixelRatio", $w374);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__scroll_to($v__f_web__scroll_to_x, $v__f_web__scroll_to_y, $v__f_web__scroll_to_smooth) {
  if (++R.calls.depth > 10000) R.stackTrap($w377);
  R.calls.last = $w377;
  try {
    $f_web__web_scroll_to($v__f_web__scroll_to_x, $v__f_web__scroll_to_y, $v__f_web__scroll_to_smooth, $w376);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__title() {
  if (++R.calls.depth > 10000) R.stackTrap($w379);
  R.calls.last = $w379;
  try {
    return $f_web__web_doc_str("title", $w378);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__set_title($v__f_web__set_title_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w381);
  R.calls.last = $w381;
  try {
    $f_web__web_set_doc_str("title", $v__f_web__set_title_s, $w380);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__referrer() {
  if (++R.calls.depth > 10000) R.stackTrap($w383);
  R.calls.last = $w383;
  try {
    return $f_web__web_doc_str("referrer", $w382);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__visibility() {
  if (++R.calls.depth > 10000) R.stackTrap($w385);
  R.calls.last = $w385;
  try {
    return $f_web__web_doc_str("visibilityState", $w384);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__user_agent() {
  if (++R.calls.depth > 10000) R.stackTrap($w387);
  R.calls.last = $w387;
  try {
    return $f_web__web_nav_str("userAgent", $w386);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__language() {
  if (++R.calls.depth > 10000) R.stackTrap($w389);
  R.calls.last = $w389;
  try {
    return $f_web__web_nav_str("language", $w388);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__is_online() {
  if (++R.calls.depth > 10000) R.stackTrap($w391);
  R.calls.last = $w391;
  try {
    return $f_web__web_nav_bool("onLine", $w390);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__alert($v__f_web__alert_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w393);
  R.calls.last = $w393;
  try {
    $f_web__web_alert($v__f_web__alert_s, $w392);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__confirm($v__f_web__confirm_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w395);
  R.calls.last = $w395;
  try {
    return $f_web__web_confirm($v__f_web__confirm_s, $w394);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__prompt($v__f_web__prompt_s, $v__f_web__prompt_default_value) {
  if (++R.calls.depth > 10000) R.stackTrap($w397);
  R.calls.last = $w397;
  try {
    return $f_web__web_prompt($v__f_web__prompt_s, $v__f_web__prompt_default_value, $w396);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__console($v__f_web__console_level, $v__f_web__console_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w399);
  R.calls.last = $w399;
  try {
    $f_web__web_console($v__f_web__console_level, $v__f_web__console_s, $w398);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__log($v__f_web__log_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w401);
  R.calls.last = $w401;
  try {
    $f_web__web_console("log", $v__f_web__log_s, $w400);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__media_matches($v__f_web__media_matches_q) {
  if (++R.calls.depth > 10000) R.stackTrap($w403);
  R.calls.last = $w403;
  try {
    return $f_web__web_mq_matches($v__f_web__media_matches_q, $w402);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__on_media($v__f_web__on_media_q, $v__f_web__on_media_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w406);
  R.calls.last = $w406;
  try {
    $f_web__web_mq_on($v__f_web__on_media_q, ($v_2_s_56) => {
  R.enterCall($w404);
  const $j1 = R.jenter();
  try {
      ($v__f_web__on_media_f)(R.deepEq($v_2_s_56, "true"));
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w405);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__clipboard_write($v__f_web__clipboard_write_text, $v__f_web__clipboard_write_done) {
  if (++R.calls.depth > 10000) R.stackTrap($w414);
  R.calls.last = $w414;
  try {
    $f_web__web_clip_write($v__f_web__clipboard_write_text, ($v_2_sid_57) => {
  R.enterCall($w412);
  const $j1 = R.jenter();
  try {
      let $v_2_id_58 = $f_web__to_i32($v_2_sid_57);
      if ($f_web__web_slot_ok($v_2_id_58, $w407)) {
          $f_web__web_slot_free($v_2_id_58, $w408);
          ($v__f_web__clipboard_write_done)(R.clone(R.variant("Result<bool>", "Ok", [true], $w409)));
      } else {
          let $v_3_m_59 = $f_web__web_slot_err($v_2_id_58, $w410);
          $f_web__web_slot_free($v_2_id_58, $w411);
          ($v__f_web__clipboard_write_done)(R.clone($f_web__fail_bool_("web::clipboard", $v_3_m_59)));
      }
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w413);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__clipboard_read($v__f_web__clipboard_read_done) {
  if (++R.calls.depth > 10000) R.stackTrap($w423);
  R.calls.last = $w423;
  try {
    $f_web__web_clip_read(($v_2_sid_60) => {
  R.enterCall($w421);
  const $j1 = R.jenter();
  try {
      let $v_2_id_61 = $f_web__to_i32($v_2_sid_60);
      if ($f_web__web_slot_ok($v_2_id_61, $w415)) {
          let $v_3_t_62 = $f_web__web_slot_text($v_2_id_61, $w416);
          $f_web__web_slot_free($v_2_id_61, $w417);
          ($v__f_web__clipboard_read_done)(R.clone(R.variant("Result<string>", "Ok", [$v_3_t_62], $w418)));
      } else {
          let $v_3_m_63 = $f_web__web_slot_err($v_2_id_61, $w419);
          $f_web__web_slot_free($v_2_id_61, $w420);
          ($v__f_web__clipboard_read_done)(R.clone($f_web__fail_string_("web::clipboard", $v_3_m_63)));
      }
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w422);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__file_read($v__f_web__file_read_h, $v__f_web__file_read_mode, $v__f_web__file_read_done) {
  if (++R.calls.depth > 10000) R.stackTrap($w432);
  R.calls.last = $w432;
  try {
    $f_web__web_file_read($v__f_web__file_read_h, $v__f_web__file_read_mode, ($v_2_sid_64) => {
  R.enterCall($w430);
  const $j1 = R.jenter();
  try {
      let $v_2_id_65 = $f_web__to_i32($v_2_sid_64);
      if ($f_web__web_slot_ok($v_2_id_65, $w424)) {
          let $v_3_t_66 = $f_web__web_slot_text($v_2_id_65, $w425);
          $f_web__web_slot_free($v_2_id_65, $w426);
          ($v__f_web__file_read_done)(R.clone(R.variant("Result<string>", "Ok", [$v_3_t_66], $w427)));
      } else {
          let $v_3_m_67 = $f_web__web_slot_err($v_2_id_65, $w428);
          $f_web__web_slot_free($v_2_id_65, $w429);
          ($v__f_web__file_read_done)(R.clone($f_web__fail_string_("web::file", $v_3_m_67)));
      }
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w431);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__download_text($v__f_web__download_text_filename, $v__f_web__download_text_mime, $v__f_web__download_text_text) {
  if (++R.calls.depth > 10000) R.stackTrap($w434);
  R.calls.last = $w434;
  try {
    $f_web__web_download($v__f_web__download_text_filename, $v__f_web__download_text_mime, $v__f_web__download_text_text, false, $w433);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__download_base64($v__f_web__download_base64_filename, $v__f_web__download_base64_mime, $v__f_web__download_base64_data) {
  if (++R.calls.depth > 10000) R.stackTrap($w436);
  R.calls.last = $w436;
  try {
    $f_web__web_download($v__f_web__download_base64_filename, $v__f_web__download_base64_mime, $v__f_web__download_base64_data, true, $w435);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__audio($v__f_web__audio_url) {
  if (++R.calls.depth > 10000) R.stackTrap($w438);
  R.calls.last = $w438;
  try {
    return R.struct("web::Audio", { h: $f_web__web_audio_new($v__f_web__audio_url, $w437) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__tone($v__f_web__tone_freq, $v__f_web__tone_ms, $v__f_web__tone_volume) {
  if (++R.calls.depth > 10000) R.stackTrap($w440);
  R.calls.last = $w440;
  try {
    return $f_web__web_tone($v__f_web__tone_freq, $v__f_web__tone_ms, $v__f_web__tone_volume, $w439);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__on_visible($v__f_web__on_visible_n, $v__f_web__on_visible_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w447);
  R.calls.last = $w447;
  try {
    return R.struct("web::Observer", { id: $f_web__web_observe("intersection", R.readField($v__f_web__on_visible_n, "h", $w441), "", ($v_2_s_68) => {
  R.enterCall($w445);
  const $j1 = R.jenter();
  try {
      let $v_2_parts_69 = R.strCall("string::split", [$v_2_s_68, "|"], $w442);
      ($v__f_web__on_visible_f)(R.deepEq(R.indexGet($v_2_parts_69, 0n, $w443), "1"), $f_web__to_f64(R.indexGet($v_2_parts_69, 1n, $w444)));
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w446) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__on_resize($v__f_web__on_resize_n, $v__f_web__on_resize_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w454);
  R.calls.last = $w454;
  try {
    return R.struct("web::Observer", { id: $f_web__web_observe("resize", R.readField($v__f_web__on_resize_n, "h", $w448), "", ($v_2_s_70) => {
  R.enterCall($w452);
  const $j1 = R.jenter();
  try {
      let $v_2_parts_71 = R.strCall("string::split", [$v_2_s_70, "|"], $w449);
      ($v__f_web__on_resize_f)($f_web__to_f64(R.indexGet($v_2_parts_71, 0n, $w450)), $f_web__to_f64(R.indexGet($v_2_parts_71, 1n, $w451)));
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w453) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__on_change_of($v__f_web__on_change_of_n, $v__f_web__on_change_of_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w463);
  R.calls.last = $w463;
  try {
    return R.struct("web::Observer", { id: $f_web__web_observe("mutation", R.readField($v__f_web__on_change_of_n, "h", $w455), "subtree=1", ($v_2_s_72) => {
  R.enterCall($w461);
  const $j1 = R.jenter();
  try {
      let $v_2_p_73 = R.strCall("string::split", [$v_2_s_72, "|"], $w456);
      ($v__f_web__on_change_of_f)(R.indexGet($v_2_p_73, 0n, $w457), R.indexGet($v_2_p_73, 1n, $w458), $f_web__to_i32(R.indexGet($v_2_p_73, 2n, $w459)), $f_web__to_i32(R.indexGet($v_2_p_73, 3n, $w460)));
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w462) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__blob_url($v__f_web__blob_url_mime, $v__f_web__blob_url_base64) {
  if (++R.calls.depth > 10000) R.stackTrap($w465);
  R.calls.last = $w465;
  try {
    return $f_web__web_blob_url($v__f_web__blob_url_mime, $v__f_web__blob_url_base64, $w464);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__revoke_url($v__f_web__revoke_url_u) {
  if (++R.calls.depth > 10000) R.stackTrap($w467);
  R.calls.last = $w467;
  try {
    $f_web__web_blob_revoke($v__f_web__revoke_url_u, $w466);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__shortcut($v__f_web__shortcut_spec, $v__f_web__shortcut_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w472);
  R.calls.last = $w472;
  try {
    let $v_1_parts_74 = R.strCall("string::split", [R.strCall("string::to_lower", [$v__f_web__shortcut_spec], $w468), "+"], $w469);
    let $v_1_want_ctrl_75 = false;
    let $v_1_want_shift_76 = false;
    let $v_1_want_alt_77 = false;
    let $v_1_want_meta_78 = false;
    let $v_1_want_mod_79 = false;
    let $v_1_key_80 = "";
    {
      const $it1 = R.deref($v_1_parts_74).$vec.slice();
      for (const $el2 of $it1) {
        const $v_1_p_81 = R.clone($el2);
      if (R.deepEq($v_1_p_81, "ctrl")) {
          $v_1_want_ctrl_75 = true;
      } else {
        if (R.deepEq($v_1_p_81, "shift")) {
            $v_1_want_shift_76 = true;
        } else {
          if (R.deepEq($v_1_p_81, "alt")) {
              $v_1_want_alt_77 = true;
          } else {
            if (R.deepEq($v_1_p_81, "meta")) {
                $v_1_want_meta_78 = true;
            } else {
              if (R.deepEq($v_1_p_81, "mod")) {
                  $v_1_want_mod_79 = true;
              } else {
                  $v_1_key_80 = $v_1_p_81;
              }
            }
          }
        }
      }
      }
    }
    return $f_web__on(R.clone($f_web__document()), "keydown", ($v_2_e_82) => {
  R.enterCall($w471);
  const $j1 = R.jenter();
  try {
      if (!R.deepEq(R.strCall("string::to_lower", [$m_web__Event_key(R.ref(() => $v_2_e_82, ($x) => { $v_2_e_82 = $x; }))], $w470), $v_1_key_80)) {
          return;
      }
      let $v_2_ctrl_ok_83 = R.deepEq($m_web__Event_ctrl(R.ref(() => $v_2_e_82, ($x) => { $v_2_e_82 = $x; })), $v_1_want_ctrl_75);
      let $v_2_meta_ok_84 = R.deepEq($m_web__Event_meta(R.ref(() => $v_2_e_82, ($x) => { $v_2_e_82 = $x; })), $v_1_want_meta_78);
      if ($v_1_want_mod_79) {
          if (!(($m_web__Event_ctrl(R.ref(() => $v_2_e_82, ($x) => { $v_2_e_82 = $x; })) || $m_web__Event_meta(R.ref(() => $v_2_e_82, ($x) => { $v_2_e_82 = $x; }))))) {
              return;
          }
          $v_2_ctrl_ok_83 = true;
          $v_2_meta_ok_84 = true;
      }
      if ((((!($v_2_ctrl_ok_83) || !($v_2_meta_ok_84)) || !R.deepEq($m_web__Event_shift(R.ref(() => $v_2_e_82, ($x) => { $v_2_e_82 = $x; })), $v_1_want_shift_76)) || !R.deepEq($m_web__Event_alt(R.ref(() => $v_2_e_82, ($x) => { $v_2_e_82 = $x; })), $v_1_want_alt_77))) {
          return;
      }
      $m_web__Event_prevent_default(R.ref(() => $v_2_e_82, ($x) => { $v_2_e_82 = $x; }));
      ($v__f_web__shortcut_f)();
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__fullpage() {
  if (++R.calls.depth > 10000) R.stackTrap($w473);
  R.calls.last = $w473;
  try {
    {
      const $it1 = [...R.deref(["h1", "#run", "#out", "#status", "#inputs"])];
      for (const $el2 of $it1) {
        const $v_1_sel_85 = R.clone($el2);
      {
        const $match3 = R.deref($f_web__query($v_1_sel_85));
        if (($match3 !== null && true)) {
          const $v_1_n_86 = R.clone($match3);
            $m_web__Node_set_style(R.ref(() => $v_1_n_86, ($x) => { $v_1_n_86 = $x; }), "display", "none");
        }
        else if (R.deepEq(null, $match3)) {
        }
      }
      }
    }
    $m_web__Node_set_style((() => { let $tmp4 = $f_web__body(); return R.ref(() => $tmp4, ($x) => { $tmp4 = $x; }); })(), "max-width", "none");
    $m_web__Node_set_style((() => { let $tmp5 = $f_web__body(); return R.ref(() => $tmp5, ($x) => { $tmp5 = $x; }); })(), "padding", "0");
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__c2d_create($v__f_canvas__c2d_create_w, $v__f_canvas__c2d_create_h, $hostWhere) { return R.hostCall("c2d_create", [$v__f_canvas__c2d_create_w, $v__f_canvas__c2d_create_h], ["int32","int32"], "int32", $hostWhere ?? $w474); }
function $f_canvas__c2d_create_ex($v__f_canvas__c2d_create_ex_w, $v__f_canvas__c2d_create_ex_h, $v__f_canvas__c2d_create_ex_alpha, $v__f_canvas__c2d_create_ex_will_read, $hostWhere) { return R.hostCall("c2d_create_ex", [$v__f_canvas__c2d_create_ex_w, $v__f_canvas__c2d_create_ex_h, $v__f_canvas__c2d_create_ex_alpha, $v__f_canvas__c2d_create_ex_will_read], ["int32","int32","bool","bool"], "int32", $hostWhere ?? $w475); }
function $f_canvas__c2d_release($v__f_canvas__c2d_release_h, $hostWhere) { return R.hostCall("c2d_release", [$v__f_canvas__c2d_release_h], ["int32"], "unit", $hostWhere ?? $w476); }
function $f_canvas__c2d_width($v__f_canvas__c2d_width_c, $hostWhere) { return R.hostCall("c2d_width", [$v__f_canvas__c2d_width_c], ["int32"], "int32", $hostWhere ?? $w477); }
function $f_canvas__c2d_height($v__f_canvas__c2d_height_c, $hostWhere) { return R.hostCall("c2d_height", [$v__f_canvas__c2d_height_c], ["int32"], "int32", $hostWhere ?? $w478); }
function $f_canvas__c2d_resize($v__f_canvas__c2d_resize_c, $v__f_canvas__c2d_resize_w, $v__f_canvas__c2d_resize_h, $hostWhere) { return R.hostCall("c2d_resize", [$v__f_canvas__c2d_resize_c, $v__f_canvas__c2d_resize_w, $v__f_canvas__c2d_resize_h], ["int32","int32","int32"], "unit", $hostWhere ?? $w479); }
function $f_canvas__c2d_dpr($hostWhere) { return R.hostCall("c2d_dpr", [], [], "float64", $hostWhere ?? $w480); }
function $f_canvas__c2d_save($v__f_canvas__c2d_save_c, $hostWhere) { return R.hostCall("c2d_save", [$v__f_canvas__c2d_save_c], ["int32"], "unit", $hostWhere ?? $w481); }
function $f_canvas__c2d_restore($v__f_canvas__c2d_restore_c, $hostWhere) { return R.hostCall("c2d_restore", [$v__f_canvas__c2d_restore_c], ["int32"], "unit", $hostWhere ?? $w482); }
function $f_canvas__c2d_reset($v__f_canvas__c2d_reset_c, $hostWhere) { return R.hostCall("c2d_reset", [$v__f_canvas__c2d_reset_c], ["int32"], "unit", $hostWhere ?? $w483); }
function $f_canvas__c2d_scale($v__f_canvas__c2d_scale_c, $v__f_canvas__c2d_scale_x, $v__f_canvas__c2d_scale_y, $hostWhere) { return R.hostCall("c2d_scale", [$v__f_canvas__c2d_scale_c, $v__f_canvas__c2d_scale_x, $v__f_canvas__c2d_scale_y], ["int32","float64","float64"], "unit", $hostWhere ?? $w484); }
function $f_canvas__c2d_rotate($v__f_canvas__c2d_rotate_c, $v__f_canvas__c2d_rotate_a, $hostWhere) { return R.hostCall("c2d_rotate", [$v__f_canvas__c2d_rotate_c, $v__f_canvas__c2d_rotate_a], ["int32","float64"], "unit", $hostWhere ?? $w485); }
function $f_canvas__c2d_translate($v__f_canvas__c2d_translate_c, $v__f_canvas__c2d_translate_x, $v__f_canvas__c2d_translate_y, $hostWhere) { return R.hostCall("c2d_translate", [$v__f_canvas__c2d_translate_c, $v__f_canvas__c2d_translate_x, $v__f_canvas__c2d_translate_y], ["int32","float64","float64"], "unit", $hostWhere ?? $w486); }
function $f_canvas__c2d_transform($v__f_canvas__c2d_transform_c, $v__f_canvas__c2d_transform_a, $v__f_canvas__c2d_transform_b, $v__f_canvas__c2d_transform_cc, $v__f_canvas__c2d_transform_d, $v__f_canvas__c2d_transform_e, $v__f_canvas__c2d_transform_f, $hostWhere) { return R.hostCall("c2d_transform", [$v__f_canvas__c2d_transform_c, $v__f_canvas__c2d_transform_a, $v__f_canvas__c2d_transform_b, $v__f_canvas__c2d_transform_cc, $v__f_canvas__c2d_transform_d, $v__f_canvas__c2d_transform_e, $v__f_canvas__c2d_transform_f], ["int32","float64","float64","float64","float64","float64","float64"], "unit", $hostWhere ?? $w487); }
function $f_canvas__c2d_set_transform($v__f_canvas__c2d_set_transform_c, $v__f_canvas__c2d_set_transform_a, $v__f_canvas__c2d_set_transform_b, $v__f_canvas__c2d_set_transform_cc, $v__f_canvas__c2d_set_transform_d, $v__f_canvas__c2d_set_transform_e, $v__f_canvas__c2d_set_transform_f, $hostWhere) { return R.hostCall("c2d_set_transform", [$v__f_canvas__c2d_set_transform_c, $v__f_canvas__c2d_set_transform_a, $v__f_canvas__c2d_set_transform_b, $v__f_canvas__c2d_set_transform_cc, $v__f_canvas__c2d_set_transform_d, $v__f_canvas__c2d_set_transform_e, $v__f_canvas__c2d_set_transform_f], ["int32","float64","float64","float64","float64","float64","float64"], "unit", $hostWhere ?? $w488); }
function $f_canvas__c2d_reset_transform($v__f_canvas__c2d_reset_transform_c, $hostWhere) { return R.hostCall("c2d_reset_transform", [$v__f_canvas__c2d_reset_transform_c], ["int32"], "unit", $hostWhere ?? $w489); }
function $f_canvas__c2d_get_transform($v__f_canvas__c2d_get_transform_c, $v__f_canvas__c2d_get_transform_i, $hostWhere) { return R.hostCall("c2d_get_transform", [$v__f_canvas__c2d_get_transform_c, $v__f_canvas__c2d_get_transform_i], ["int32","int32"], "float64", $hostWhere ?? $w490); }
function $f_canvas__c2d_set_num($v__f_canvas__c2d_set_num_c, $v__f_canvas__c2d_set_num_p, $v__f_canvas__c2d_set_num_v, $hostWhere) { return R.hostCall("c2d_set_num", [$v__f_canvas__c2d_set_num_c, $v__f_canvas__c2d_set_num_p, $v__f_canvas__c2d_set_num_v], ["int32","string","float64"], "unit", $hostWhere ?? $w491); }
function $f_canvas__c2d_get_num($v__f_canvas__c2d_get_num_c, $v__f_canvas__c2d_get_num_p, $hostWhere) { return R.hostCall("c2d_get_num", [$v__f_canvas__c2d_get_num_c, $v__f_canvas__c2d_get_num_p], ["int32","string"], "float64", $hostWhere ?? $w492); }
function $f_canvas__c2d_set_str($v__f_canvas__c2d_set_str_c, $v__f_canvas__c2d_set_str_p, $v__f_canvas__c2d_set_str_v, $hostWhere) { return R.hostCall("c2d_set_str", [$v__f_canvas__c2d_set_str_c, $v__f_canvas__c2d_set_str_p, $v__f_canvas__c2d_set_str_v], ["int32","string","string"], "unit", $hostWhere ?? $w493); }
function $f_canvas__c2d_get_str($v__f_canvas__c2d_get_str_c, $v__f_canvas__c2d_get_str_p, $hostWhere) { return R.hostCall("c2d_get_str", [$v__f_canvas__c2d_get_str_c, $v__f_canvas__c2d_get_str_p], ["int32","string"], "string", $hostWhere ?? $w494); }
function $f_canvas__c2d_set_bool($v__f_canvas__c2d_set_bool_c, $v__f_canvas__c2d_set_bool_p, $v__f_canvas__c2d_set_bool_v, $hostWhere) { return R.hostCall("c2d_set_bool", [$v__f_canvas__c2d_set_bool_c, $v__f_canvas__c2d_set_bool_p, $v__f_canvas__c2d_set_bool_v], ["int32","string","bool"], "unit", $hostWhere ?? $w495); }
function $f_canvas__c2d_get_bool($v__f_canvas__c2d_get_bool_c, $v__f_canvas__c2d_get_bool_p, $hostWhere) { return R.hostCall("c2d_get_bool", [$v__f_canvas__c2d_get_bool_c, $v__f_canvas__c2d_get_bool_p], ["int32","string"], "bool", $hostWhere ?? $w496); }
function $f_canvas__c2d_set_fill_gradient($v__f_canvas__c2d_set_fill_gradient_c, $v__f_canvas__c2d_set_fill_gradient_g, $hostWhere) { return R.hostCall("c2d_set_fill_gradient", [$v__f_canvas__c2d_set_fill_gradient_c, $v__f_canvas__c2d_set_fill_gradient_g], ["int32","int32"], "unit", $hostWhere ?? $w497); }
function $f_canvas__c2d_set_stroke_gradient($v__f_canvas__c2d_set_stroke_gradient_c, $v__f_canvas__c2d_set_stroke_gradient_g, $hostWhere) { return R.hostCall("c2d_set_stroke_gradient", [$v__f_canvas__c2d_set_stroke_gradient_c, $v__f_canvas__c2d_set_stroke_gradient_g], ["int32","int32"], "unit", $hostWhere ?? $w498); }
function $f_canvas__c2d_set_fill_pattern($v__f_canvas__c2d_set_fill_pattern_c, $v__f_canvas__c2d_set_fill_pattern_p, $hostWhere) { return R.hostCall("c2d_set_fill_pattern", [$v__f_canvas__c2d_set_fill_pattern_c, $v__f_canvas__c2d_set_fill_pattern_p], ["int32","int32"], "unit", $hostWhere ?? $w499); }
function $f_canvas__c2d_set_stroke_pattern($v__f_canvas__c2d_set_stroke_pattern_c, $v__f_canvas__c2d_set_stroke_pattern_p, $hostWhere) { return R.hostCall("c2d_set_stroke_pattern", [$v__f_canvas__c2d_set_stroke_pattern_c, $v__f_canvas__c2d_set_stroke_pattern_p], ["int32","int32"], "unit", $hostWhere ?? $w500); }
function $f_canvas__c2d_set_line_dash($v__f_canvas__c2d_set_line_dash_c, $v__f_canvas__c2d_set_line_dash_csv, $hostWhere) { return R.hostCall("c2d_set_line_dash", [$v__f_canvas__c2d_set_line_dash_c, $v__f_canvas__c2d_set_line_dash_csv], ["int32","string"], "unit", $hostWhere ?? $w501); }
function $f_canvas__c2d_get_line_dash($v__f_canvas__c2d_get_line_dash_c, $hostWhere) { return R.hostCall("c2d_get_line_dash", [$v__f_canvas__c2d_get_line_dash_c], ["int32"], "string", $hostWhere ?? $w502); }
function $f_canvas__c2d_clear_rect($v__f_canvas__c2d_clear_rect_c, $v__f_canvas__c2d_clear_rect_x, $v__f_canvas__c2d_clear_rect_y, $v__f_canvas__c2d_clear_rect_w, $v__f_canvas__c2d_clear_rect_h, $hostWhere) { return R.hostCall("c2d_clear_rect", [$v__f_canvas__c2d_clear_rect_c, $v__f_canvas__c2d_clear_rect_x, $v__f_canvas__c2d_clear_rect_y, $v__f_canvas__c2d_clear_rect_w, $v__f_canvas__c2d_clear_rect_h], ["int32","float64","float64","float64","float64"], "unit", $hostWhere ?? $w503); }
function $f_canvas__c2d_fill_rect($v__f_canvas__c2d_fill_rect_c, $v__f_canvas__c2d_fill_rect_x, $v__f_canvas__c2d_fill_rect_y, $v__f_canvas__c2d_fill_rect_w, $v__f_canvas__c2d_fill_rect_h, $hostWhere) { return R.hostCall("c2d_fill_rect", [$v__f_canvas__c2d_fill_rect_c, $v__f_canvas__c2d_fill_rect_x, $v__f_canvas__c2d_fill_rect_y, $v__f_canvas__c2d_fill_rect_w, $v__f_canvas__c2d_fill_rect_h], ["int32","float64","float64","float64","float64"], "unit", $hostWhere ?? $w504); }
function $f_canvas__c2d_stroke_rect($v__f_canvas__c2d_stroke_rect_c, $v__f_canvas__c2d_stroke_rect_x, $v__f_canvas__c2d_stroke_rect_y, $v__f_canvas__c2d_stroke_rect_w, $v__f_canvas__c2d_stroke_rect_h, $hostWhere) { return R.hostCall("c2d_stroke_rect", [$v__f_canvas__c2d_stroke_rect_c, $v__f_canvas__c2d_stroke_rect_x, $v__f_canvas__c2d_stroke_rect_y, $v__f_canvas__c2d_stroke_rect_w, $v__f_canvas__c2d_stroke_rect_h], ["int32","float64","float64","float64","float64"], "unit", $hostWhere ?? $w505); }
function $f_canvas__c2d_begin_path($v__f_canvas__c2d_begin_path_c, $hostWhere) { return R.hostCall("c2d_begin_path", [$v__f_canvas__c2d_begin_path_c], ["int32"], "unit", $hostWhere ?? $w506); }
function $f_canvas__c2d_close_path($v__f_canvas__c2d_close_path_t, $hostWhere) { return R.hostCall("c2d_close_path", [$v__f_canvas__c2d_close_path_t], ["int32"], "unit", $hostWhere ?? $w507); }
function $f_canvas__c2d_move_to($v__f_canvas__c2d_move_to_t, $v__f_canvas__c2d_move_to_x, $v__f_canvas__c2d_move_to_y, $hostWhere) { return R.hostCall("c2d_move_to", [$v__f_canvas__c2d_move_to_t, $v__f_canvas__c2d_move_to_x, $v__f_canvas__c2d_move_to_y], ["int32","float64","float64"], "unit", $hostWhere ?? $w508); }
function $f_canvas__c2d_line_to($v__f_canvas__c2d_line_to_t, $v__f_canvas__c2d_line_to_x, $v__f_canvas__c2d_line_to_y, $hostWhere) { return R.hostCall("c2d_line_to", [$v__f_canvas__c2d_line_to_t, $v__f_canvas__c2d_line_to_x, $v__f_canvas__c2d_line_to_y], ["int32","float64","float64"], "unit", $hostWhere ?? $w509); }
function $f_canvas__c2d_bezier_to($v__f_canvas__c2d_bezier_to_t, $v__f_canvas__c2d_bezier_to_a, $v__f_canvas__c2d_bezier_to_b, $v__f_canvas__c2d_bezier_to_c1, $v__f_canvas__c2d_bezier_to_d, $v__f_canvas__c2d_bezier_to_e, $v__f_canvas__c2d_bezier_to_f, $hostWhere) { return R.hostCall("c2d_bezier_to", [$v__f_canvas__c2d_bezier_to_t, $v__f_canvas__c2d_bezier_to_a, $v__f_canvas__c2d_bezier_to_b, $v__f_canvas__c2d_bezier_to_c1, $v__f_canvas__c2d_bezier_to_d, $v__f_canvas__c2d_bezier_to_e, $v__f_canvas__c2d_bezier_to_f], ["int32","float64","float64","float64","float64","float64","float64"], "unit", $hostWhere ?? $w510); }
function $f_canvas__c2d_quad_to($v__f_canvas__c2d_quad_to_t, $v__f_canvas__c2d_quad_to_a, $v__f_canvas__c2d_quad_to_b, $v__f_canvas__c2d_quad_to_c1, $v__f_canvas__c2d_quad_to_d, $hostWhere) { return R.hostCall("c2d_quad_to", [$v__f_canvas__c2d_quad_to_t, $v__f_canvas__c2d_quad_to_a, $v__f_canvas__c2d_quad_to_b, $v__f_canvas__c2d_quad_to_c1, $v__f_canvas__c2d_quad_to_d], ["int32","float64","float64","float64","float64"], "unit", $hostWhere ?? $w511); }
function $f_canvas__c2d_arc($v__f_canvas__c2d_arc_t, $v__f_canvas__c2d_arc_x, $v__f_canvas__c2d_arc_y, $v__f_canvas__c2d_arc_r, $v__f_canvas__c2d_arc_a0, $v__f_canvas__c2d_arc_a1, $v__f_canvas__c2d_arc_ccw, $hostWhere) { return R.hostCall("c2d_arc", [$v__f_canvas__c2d_arc_t, $v__f_canvas__c2d_arc_x, $v__f_canvas__c2d_arc_y, $v__f_canvas__c2d_arc_r, $v__f_canvas__c2d_arc_a0, $v__f_canvas__c2d_arc_a1, $v__f_canvas__c2d_arc_ccw], ["int32","float64","float64","float64","float64","float64","bool"], "unit", $hostWhere ?? $w512); }
function $f_canvas__c2d_arc_to($v__f_canvas__c2d_arc_to_t, $v__f_canvas__c2d_arc_to_x1, $v__f_canvas__c2d_arc_to_y1, $v__f_canvas__c2d_arc_to_x2, $v__f_canvas__c2d_arc_to_y2, $v__f_canvas__c2d_arc_to_r, $hostWhere) { return R.hostCall("c2d_arc_to", [$v__f_canvas__c2d_arc_to_t, $v__f_canvas__c2d_arc_to_x1, $v__f_canvas__c2d_arc_to_y1, $v__f_canvas__c2d_arc_to_x2, $v__f_canvas__c2d_arc_to_y2, $v__f_canvas__c2d_arc_to_r], ["int32","float64","float64","float64","float64","float64"], "unit", $hostWhere ?? $w513); }
function $f_canvas__c2d_ellipse($v__f_canvas__c2d_ellipse_t, $v__f_canvas__c2d_ellipse_x, $v__f_canvas__c2d_ellipse_y, $v__f_canvas__c2d_ellipse_rx, $v__f_canvas__c2d_ellipse_ry, $v__f_canvas__c2d_ellipse_rot, $v__f_canvas__c2d_ellipse_a0, $v__f_canvas__c2d_ellipse_a1, $v__f_canvas__c2d_ellipse_ccw, $hostWhere) { return R.hostCall("c2d_ellipse", [$v__f_canvas__c2d_ellipse_t, $v__f_canvas__c2d_ellipse_x, $v__f_canvas__c2d_ellipse_y, $v__f_canvas__c2d_ellipse_rx, $v__f_canvas__c2d_ellipse_ry, $v__f_canvas__c2d_ellipse_rot, $v__f_canvas__c2d_ellipse_a0, $v__f_canvas__c2d_ellipse_a1, $v__f_canvas__c2d_ellipse_ccw], ["int32","float64","float64","float64","float64","float64","float64","float64","bool"], "unit", $hostWhere ?? $w514); }
function $f_canvas__c2d_rect($v__f_canvas__c2d_rect_t, $v__f_canvas__c2d_rect_x, $v__f_canvas__c2d_rect_y, $v__f_canvas__c2d_rect_w, $v__f_canvas__c2d_rect_h, $hostWhere) { return R.hostCall("c2d_rect", [$v__f_canvas__c2d_rect_t, $v__f_canvas__c2d_rect_x, $v__f_canvas__c2d_rect_y, $v__f_canvas__c2d_rect_w, $v__f_canvas__c2d_rect_h], ["int32","float64","float64","float64","float64"], "unit", $hostWhere ?? $w515); }
function $f_canvas__c2d_round_rect($v__f_canvas__c2d_round_rect_t, $v__f_canvas__c2d_round_rect_x, $v__f_canvas__c2d_round_rect_y, $v__f_canvas__c2d_round_rect_w, $v__f_canvas__c2d_round_rect_h, $v__f_canvas__c2d_round_rect_r, $hostWhere) { return R.hostCall("c2d_round_rect", [$v__f_canvas__c2d_round_rect_t, $v__f_canvas__c2d_round_rect_x, $v__f_canvas__c2d_round_rect_y, $v__f_canvas__c2d_round_rect_w, $v__f_canvas__c2d_round_rect_h, $v__f_canvas__c2d_round_rect_r], ["int32","float64","float64","float64","float64","float64"], "unit", $hostWhere ?? $w516); }
function $f_canvas__c2d_fill($v__f_canvas__c2d_fill_c, $v__f_canvas__c2d_fill_r, $hostWhere) { return R.hostCall("c2d_fill", [$v__f_canvas__c2d_fill_c, $v__f_canvas__c2d_fill_r], ["int32","string"], "unit", $hostWhere ?? $w517); }
function $f_canvas__c2d_stroke($v__f_canvas__c2d_stroke_c, $hostWhere) { return R.hostCall("c2d_stroke", [$v__f_canvas__c2d_stroke_c], ["int32"], "unit", $hostWhere ?? $w518); }
function $f_canvas__c2d_clip($v__f_canvas__c2d_clip_c, $v__f_canvas__c2d_clip_r, $hostWhere) { return R.hostCall("c2d_clip", [$v__f_canvas__c2d_clip_c, $v__f_canvas__c2d_clip_r], ["int32","string"], "unit", $hostWhere ?? $w519); }
function $f_canvas__c2d_fill_path($v__f_canvas__c2d_fill_path_c, $v__f_canvas__c2d_fill_path_p, $v__f_canvas__c2d_fill_path_r, $hostWhere) { return R.hostCall("c2d_fill_path", [$v__f_canvas__c2d_fill_path_c, $v__f_canvas__c2d_fill_path_p, $v__f_canvas__c2d_fill_path_r], ["int32","int32","string"], "unit", $hostWhere ?? $w520); }
function $f_canvas__c2d_stroke_path($v__f_canvas__c2d_stroke_path_c, $v__f_canvas__c2d_stroke_path_p, $hostWhere) { return R.hostCall("c2d_stroke_path", [$v__f_canvas__c2d_stroke_path_c, $v__f_canvas__c2d_stroke_path_p], ["int32","int32"], "unit", $hostWhere ?? $w521); }
function $f_canvas__c2d_clip_path($v__f_canvas__c2d_clip_path_c, $v__f_canvas__c2d_clip_path_p, $v__f_canvas__c2d_clip_path_r, $hostWhere) { return R.hostCall("c2d_clip_path", [$v__f_canvas__c2d_clip_path_c, $v__f_canvas__c2d_clip_path_p, $v__f_canvas__c2d_clip_path_r], ["int32","int32","string"], "unit", $hostWhere ?? $w522); }
function $f_canvas__c2d_in_path($v__f_canvas__c2d_in_path_c, $v__f_canvas__c2d_in_path_x, $v__f_canvas__c2d_in_path_y, $v__f_canvas__c2d_in_path_r, $hostWhere) { return R.hostCall("c2d_in_path", [$v__f_canvas__c2d_in_path_c, $v__f_canvas__c2d_in_path_x, $v__f_canvas__c2d_in_path_y, $v__f_canvas__c2d_in_path_r], ["int32","float64","float64","string"], "bool", $hostWhere ?? $w523); }
function $f_canvas__c2d_in_path_p($v__f_canvas__c2d_in_path_p_c, $v__f_canvas__c2d_in_path_p_p, $v__f_canvas__c2d_in_path_p_x, $v__f_canvas__c2d_in_path_p_y, $v__f_canvas__c2d_in_path_p_r, $hostWhere) { return R.hostCall("c2d_in_path_p", [$v__f_canvas__c2d_in_path_p_c, $v__f_canvas__c2d_in_path_p_p, $v__f_canvas__c2d_in_path_p_x, $v__f_canvas__c2d_in_path_p_y, $v__f_canvas__c2d_in_path_p_r], ["int32","int32","float64","float64","string"], "bool", $hostWhere ?? $w524); }
function $f_canvas__c2d_in_stroke($v__f_canvas__c2d_in_stroke_c, $v__f_canvas__c2d_in_stroke_x, $v__f_canvas__c2d_in_stroke_y, $hostWhere) { return R.hostCall("c2d_in_stroke", [$v__f_canvas__c2d_in_stroke_c, $v__f_canvas__c2d_in_stroke_x, $v__f_canvas__c2d_in_stroke_y], ["int32","float64","float64"], "bool", $hostWhere ?? $w525); }
function $f_canvas__c2d_in_stroke_p($v__f_canvas__c2d_in_stroke_p_c, $v__f_canvas__c2d_in_stroke_p_p, $v__f_canvas__c2d_in_stroke_p_x, $v__f_canvas__c2d_in_stroke_p_y, $hostWhere) { return R.hostCall("c2d_in_stroke_p", [$v__f_canvas__c2d_in_stroke_p_c, $v__f_canvas__c2d_in_stroke_p_p, $v__f_canvas__c2d_in_stroke_p_x, $v__f_canvas__c2d_in_stroke_p_y], ["int32","int32","float64","float64"], "bool", $hostWhere ?? $w526); }
function $f_canvas__c2d_path_new($hostWhere) { return R.hostCall("c2d_path_new", [], [], "int32", $hostWhere ?? $w527); }
function $f_canvas__c2d_path_from_svg($v__f_canvas__c2d_path_from_svg_d, $hostWhere) { return R.hostCall("c2d_path_from_svg", [$v__f_canvas__c2d_path_from_svg_d], ["string"], "int32", $hostWhere ?? $w528); }
function $f_canvas__c2d_path_add($v__f_canvas__c2d_path_add_p, $v__f_canvas__c2d_path_add_q, $v__f_canvas__c2d_path_add_a, $v__f_canvas__c2d_path_add_b, $v__f_canvas__c2d_path_add_c1, $v__f_canvas__c2d_path_add_d, $v__f_canvas__c2d_path_add_e, $v__f_canvas__c2d_path_add_f, $hostWhere) { return R.hostCall("c2d_path_add", [$v__f_canvas__c2d_path_add_p, $v__f_canvas__c2d_path_add_q, $v__f_canvas__c2d_path_add_a, $v__f_canvas__c2d_path_add_b, $v__f_canvas__c2d_path_add_c1, $v__f_canvas__c2d_path_add_d, $v__f_canvas__c2d_path_add_e, $v__f_canvas__c2d_path_add_f], ["int32","int32","float64","float64","float64","float64","float64","float64"], "unit", $hostWhere ?? $w529); }
function $f_canvas__c2d_fill_text($v__f_canvas__c2d_fill_text_c, $v__f_canvas__c2d_fill_text_s, $v__f_canvas__c2d_fill_text_x, $v__f_canvas__c2d_fill_text_y, $v__f_canvas__c2d_fill_text_maxw, $hostWhere) { return R.hostCall("c2d_fill_text", [$v__f_canvas__c2d_fill_text_c, $v__f_canvas__c2d_fill_text_s, $v__f_canvas__c2d_fill_text_x, $v__f_canvas__c2d_fill_text_y, $v__f_canvas__c2d_fill_text_maxw], ["int32","string","float64","float64","float64"], "unit", $hostWhere ?? $w530); }
function $f_canvas__c2d_stroke_text($v__f_canvas__c2d_stroke_text_c, $v__f_canvas__c2d_stroke_text_s, $v__f_canvas__c2d_stroke_text_x, $v__f_canvas__c2d_stroke_text_y, $v__f_canvas__c2d_stroke_text_maxw, $hostWhere) { return R.hostCall("c2d_stroke_text", [$v__f_canvas__c2d_stroke_text_c, $v__f_canvas__c2d_stroke_text_s, $v__f_canvas__c2d_stroke_text_x, $v__f_canvas__c2d_stroke_text_y, $v__f_canvas__c2d_stroke_text_maxw], ["int32","string","float64","float64","float64"], "unit", $hostWhere ?? $w531); }
function $f_canvas__c2d_measure($v__f_canvas__c2d_measure_c, $v__f_canvas__c2d_measure_s, $hostWhere) { return R.hostCall("c2d_measure", [$v__f_canvas__c2d_measure_c, $v__f_canvas__c2d_measure_s], ["int32","string"], "float64", $hostWhere ?? $w532); }
function $f_canvas__c2d_metric($v__f_canvas__c2d_metric_c, $v__f_canvas__c2d_metric_name, $hostWhere) { return R.hostCall("c2d_metric", [$v__f_canvas__c2d_metric_c, $v__f_canvas__c2d_metric_name], ["int32","string"], "float64", $hostWhere ?? $w533); }
function $f_canvas__c2d_linear_gradient($v__f_canvas__c2d_linear_gradient_c, $v__f_canvas__c2d_linear_gradient_x0, $v__f_canvas__c2d_linear_gradient_y0, $v__f_canvas__c2d_linear_gradient_x1, $v__f_canvas__c2d_linear_gradient_y1, $hostWhere) { return R.hostCall("c2d_linear_gradient", [$v__f_canvas__c2d_linear_gradient_c, $v__f_canvas__c2d_linear_gradient_x0, $v__f_canvas__c2d_linear_gradient_y0, $v__f_canvas__c2d_linear_gradient_x1, $v__f_canvas__c2d_linear_gradient_y1], ["int32","float64","float64","float64","float64"], "int32", $hostWhere ?? $w534); }
function $f_canvas__c2d_radial_gradient($v__f_canvas__c2d_radial_gradient_c, $v__f_canvas__c2d_radial_gradient_x0, $v__f_canvas__c2d_radial_gradient_y0, $v__f_canvas__c2d_radial_gradient_r0, $v__f_canvas__c2d_radial_gradient_x1, $v__f_canvas__c2d_radial_gradient_y1, $v__f_canvas__c2d_radial_gradient_r1, $hostWhere) { return R.hostCall("c2d_radial_gradient", [$v__f_canvas__c2d_radial_gradient_c, $v__f_canvas__c2d_radial_gradient_x0, $v__f_canvas__c2d_radial_gradient_y0, $v__f_canvas__c2d_radial_gradient_r0, $v__f_canvas__c2d_radial_gradient_x1, $v__f_canvas__c2d_radial_gradient_y1, $v__f_canvas__c2d_radial_gradient_r1], ["int32","float64","float64","float64","float64","float64","float64"], "int32", $hostWhere ?? $w535); }
function $f_canvas__c2d_conic_gradient($v__f_canvas__c2d_conic_gradient_c, $v__f_canvas__c2d_conic_gradient_a, $v__f_canvas__c2d_conic_gradient_x, $v__f_canvas__c2d_conic_gradient_y, $hostWhere) { return R.hostCall("c2d_conic_gradient", [$v__f_canvas__c2d_conic_gradient_c, $v__f_canvas__c2d_conic_gradient_a, $v__f_canvas__c2d_conic_gradient_x, $v__f_canvas__c2d_conic_gradient_y], ["int32","float64","float64","float64"], "int32", $hostWhere ?? $w536); }
function $f_canvas__c2d_gradient_stop($v__f_canvas__c2d_gradient_stop_g, $v__f_canvas__c2d_gradient_stop_off, $v__f_canvas__c2d_gradient_stop_css, $hostWhere) { return R.hostCall("c2d_gradient_stop", [$v__f_canvas__c2d_gradient_stop_g, $v__f_canvas__c2d_gradient_stop_off, $v__f_canvas__c2d_gradient_stop_css], ["int32","float64","string"], "unit", $hostWhere ?? $w537); }
function $f_canvas__c2d_pattern($v__f_canvas__c2d_pattern_c, $v__f_canvas__c2d_pattern_src, $v__f_canvas__c2d_pattern_rep, $hostWhere) { return R.hostCall("c2d_pattern", [$v__f_canvas__c2d_pattern_c, $v__f_canvas__c2d_pattern_src, $v__f_canvas__c2d_pattern_rep], ["int32","int32","string"], "int32", $hostWhere ?? $w538); }
function $f_canvas__c2d_pattern_transform($v__f_canvas__c2d_pattern_transform_p, $v__f_canvas__c2d_pattern_transform_a, $v__f_canvas__c2d_pattern_transform_b, $v__f_canvas__c2d_pattern_transform_c1, $v__f_canvas__c2d_pattern_transform_d, $v__f_canvas__c2d_pattern_transform_e, $v__f_canvas__c2d_pattern_transform_f, $hostWhere) { return R.hostCall("c2d_pattern_transform", [$v__f_canvas__c2d_pattern_transform_p, $v__f_canvas__c2d_pattern_transform_a, $v__f_canvas__c2d_pattern_transform_b, $v__f_canvas__c2d_pattern_transform_c1, $v__f_canvas__c2d_pattern_transform_d, $v__f_canvas__c2d_pattern_transform_e, $v__f_canvas__c2d_pattern_transform_f], ["int32","float64","float64","float64","float64","float64","float64"], "unit", $hostWhere ?? $w539); }
function $f_canvas__c2d_image_load($v__f_canvas__c2d_image_load_url, $hostWhere) { return R.hostCall("c2d_image_load", [$v__f_canvas__c2d_image_load_url], ["string"], "int32", $hostWhere ?? $w540); }
function $f_canvas__c2d_image_from_bytes($v__f_canvas__c2d_image_from_bytes_b, $v__f_canvas__c2d_image_from_bytes_mime, $hostWhere) { return R.hostCall("c2d_image_from_bytes", [$v__f_canvas__c2d_image_from_bytes_b, $v__f_canvas__c2d_image_from_bytes_mime], ["bytes","string"], "int32", $hostWhere ?? $w541); }
function $f_canvas__c2d_image_ready($v__f_canvas__c2d_image_ready_h, $hostWhere) { return R.hostCall("c2d_image_ready", [$v__f_canvas__c2d_image_ready_h], ["int32"], "bool", $hostWhere ?? $w542); }
function $f_canvas__c2d_image_failed($v__f_canvas__c2d_image_failed_h, $hostWhere) { return R.hostCall("c2d_image_failed", [$v__f_canvas__c2d_image_failed_h], ["int32"], "bool", $hostWhere ?? $w543); }
function $f_canvas__c2d_image_on_load($v__f_canvas__c2d_image_on_load_h, $v__f_canvas__c2d_image_on_load_f, $hostWhere) { return R.hostCall("c2d_image_on_load", [$v__f_canvas__c2d_image_on_load_h, $v__f_canvas__c2d_image_on_load_f], ["int32","callback:unit"], "unit", $hostWhere ?? $w544); }
function $f_canvas__c2d_image_width($v__f_canvas__c2d_image_width_h, $hostWhere) { return R.hostCall("c2d_image_width", [$v__f_canvas__c2d_image_width_h], ["int32"], "float64", $hostWhere ?? $w545); }
function $f_canvas__c2d_image_height($v__f_canvas__c2d_image_height_h, $hostWhere) { return R.hostCall("c2d_image_height", [$v__f_canvas__c2d_image_height_h], ["int32"], "float64", $hostWhere ?? $w546); }
function $f_canvas__c2d_draw_image($v__f_canvas__c2d_draw_image_c, $v__f_canvas__c2d_draw_image_s, $v__f_canvas__c2d_draw_image_x, $v__f_canvas__c2d_draw_image_y, $hostWhere) { return R.hostCall("c2d_draw_image", [$v__f_canvas__c2d_draw_image_c, $v__f_canvas__c2d_draw_image_s, $v__f_canvas__c2d_draw_image_x, $v__f_canvas__c2d_draw_image_y], ["int32","int32","float64","float64"], "unit", $hostWhere ?? $w547); }
function $f_canvas__c2d_draw_image_scaled($v__f_canvas__c2d_draw_image_scaled_c, $v__f_canvas__c2d_draw_image_scaled_s, $v__f_canvas__c2d_draw_image_scaled_x, $v__f_canvas__c2d_draw_image_scaled_y, $v__f_canvas__c2d_draw_image_scaled_w, $v__f_canvas__c2d_draw_image_scaled_h, $hostWhere) { return R.hostCall("c2d_draw_image_scaled", [$v__f_canvas__c2d_draw_image_scaled_c, $v__f_canvas__c2d_draw_image_scaled_s, $v__f_canvas__c2d_draw_image_scaled_x, $v__f_canvas__c2d_draw_image_scaled_y, $v__f_canvas__c2d_draw_image_scaled_w, $v__f_canvas__c2d_draw_image_scaled_h], ["int32","int32","float64","float64","float64","float64"], "unit", $hostWhere ?? $w548); }
function $f_canvas__c2d_draw_image_sub($v__f_canvas__c2d_draw_image_sub_c, $v__f_canvas__c2d_draw_image_sub_s, $v__f_canvas__c2d_draw_image_sub_sx, $v__f_canvas__c2d_draw_image_sub_sy, $v__f_canvas__c2d_draw_image_sub_sw, $v__f_canvas__c2d_draw_image_sub_sh, $v__f_canvas__c2d_draw_image_sub_dx, $v__f_canvas__c2d_draw_image_sub_dy, $v__f_canvas__c2d_draw_image_sub_dw, $v__f_canvas__c2d_draw_image_sub_dh, $hostWhere) { return R.hostCall("c2d_draw_image_sub", [$v__f_canvas__c2d_draw_image_sub_c, $v__f_canvas__c2d_draw_image_sub_s, $v__f_canvas__c2d_draw_image_sub_sx, $v__f_canvas__c2d_draw_image_sub_sy, $v__f_canvas__c2d_draw_image_sub_sw, $v__f_canvas__c2d_draw_image_sub_sh, $v__f_canvas__c2d_draw_image_sub_dx, $v__f_canvas__c2d_draw_image_sub_dy, $v__f_canvas__c2d_draw_image_sub_dw, $v__f_canvas__c2d_draw_image_sub_dh], ["int32","int32","float64","float64","float64","float64","float64","float64","float64","float64"], "unit", $hostWhere ?? $w549); }
function $f_canvas__c2d_to_data_url($v__f_canvas__c2d_to_data_url_c, $v__f_canvas__c2d_to_data_url_t, $v__f_canvas__c2d_to_data_url_q, $hostWhere) { return R.hostCall("c2d_to_data_url", [$v__f_canvas__c2d_to_data_url_c, $v__f_canvas__c2d_to_data_url_t, $v__f_canvas__c2d_to_data_url_q], ["int32","string","float64"], "string", $hostWhere ?? $w550); }
function $f_canvas__c2d_get_image_data($v__f_canvas__c2d_get_image_data_c, $v__f_canvas__c2d_get_image_data_x, $v__f_canvas__c2d_get_image_data_y, $v__f_canvas__c2d_get_image_data_w, $v__f_canvas__c2d_get_image_data_h, $hostWhere) { return R.hostCall("c2d_get_image_data", [$v__f_canvas__c2d_get_image_data_c, $v__f_canvas__c2d_get_image_data_x, $v__f_canvas__c2d_get_image_data_y, $v__f_canvas__c2d_get_image_data_w, $v__f_canvas__c2d_get_image_data_h], ["int32","int32","int32","int32","int32"], "int32", $hostWhere ?? $w551); }
function $f_canvas__c2d_image_data_new($v__f_canvas__c2d_image_data_new_w, $v__f_canvas__c2d_image_data_new_h, $hostWhere) { return R.hostCall("c2d_image_data_new", [$v__f_canvas__c2d_image_data_new_w, $v__f_canvas__c2d_image_data_new_h], ["int32","int32"], "int32", $hostWhere ?? $w552); }
function $f_canvas__c2d_image_data_width($v__f_canvas__c2d_image_data_width_d, $hostWhere) { return R.hostCall("c2d_image_data_width", [$v__f_canvas__c2d_image_data_width_d], ["int32"], "int32", $hostWhere ?? $w553); }
function $f_canvas__c2d_image_data_height($v__f_canvas__c2d_image_data_height_d, $hostWhere) { return R.hostCall("c2d_image_data_height", [$v__f_canvas__c2d_image_data_height_d], ["int32"], "int32", $hostWhere ?? $w554); }
function $f_canvas__c2d_pixel($v__f_canvas__c2d_pixel_d, $v__f_canvas__c2d_pixel_x, $v__f_canvas__c2d_pixel_y, $hostWhere) { return R.hostCall("c2d_pixel", [$v__f_canvas__c2d_pixel_d, $v__f_canvas__c2d_pixel_x, $v__f_canvas__c2d_pixel_y], ["int32","int32","int32"], "uint32", $hostWhere ?? $w555); }
function $f_canvas__c2d_set_pixel($v__f_canvas__c2d_set_pixel_d, $v__f_canvas__c2d_set_pixel_x, $v__f_canvas__c2d_set_pixel_y, $v__f_canvas__c2d_set_pixel_v, $hostWhere) { return R.hostCall("c2d_set_pixel", [$v__f_canvas__c2d_set_pixel_d, $v__f_canvas__c2d_set_pixel_x, $v__f_canvas__c2d_set_pixel_y, $v__f_canvas__c2d_set_pixel_v], ["int32","int32","int32","uint32"], "unit", $hostWhere ?? $w556); }
function $f_canvas__c2d_image_data_bytes($v__f_canvas__c2d_image_data_bytes_d, $hostWhere) { return R.hostCall("c2d_image_data_bytes", [$v__f_canvas__c2d_image_data_bytes_d], ["int32"], "bytes", $hostWhere ?? $w557); }
function $f_canvas__c2d_image_data_set_bytes($v__f_canvas__c2d_image_data_set_bytes_d, $v__f_canvas__c2d_image_data_set_bytes_b, $hostWhere) { return R.hostCall("c2d_image_data_set_bytes", [$v__f_canvas__c2d_image_data_set_bytes_d, $v__f_canvas__c2d_image_data_set_bytes_b], ["int32","bytes"], "unit", $hostWhere ?? $w558); }
function $f_canvas__c2d_get_image_data_into($v__f_canvas__c2d_get_image_data_into_c, $v__f_canvas__c2d_get_image_data_into_d, $v__f_canvas__c2d_get_image_data_into_x, $v__f_canvas__c2d_get_image_data_into_y, $hostWhere) { return R.hostCall("c2d_get_image_data_into", [$v__f_canvas__c2d_get_image_data_into_c, $v__f_canvas__c2d_get_image_data_into_d, $v__f_canvas__c2d_get_image_data_into_x, $v__f_canvas__c2d_get_image_data_into_y], ["int32","int32","int32","int32"], "unit", $hostWhere ?? $w559); }
function $f_canvas__c2d_image_data_allocs($hostWhere) { return R.hostCall("c2d_image_data_allocs", [], [], "int32", $hostWhere ?? $w560); }
function $f_canvas__c2d_put_image_data($v__f_canvas__c2d_put_image_data_c, $v__f_canvas__c2d_put_image_data_d, $v__f_canvas__c2d_put_image_data_x, $v__f_canvas__c2d_put_image_data_y, $hostWhere) { return R.hostCall("c2d_put_image_data", [$v__f_canvas__c2d_put_image_data_c, $v__f_canvas__c2d_put_image_data_d, $v__f_canvas__c2d_put_image_data_x, $v__f_canvas__c2d_put_image_data_y], ["int32","int32","int32","int32"], "unit", $hostWhere ?? $w561); }
function $f_canvas__c2d_put_image_data_dirty($v__f_canvas__c2d_put_image_data_dirty_c, $v__f_canvas__c2d_put_image_data_dirty_d, $v__f_canvas__c2d_put_image_data_dirty_x, $v__f_canvas__c2d_put_image_data_dirty_y, $v__f_canvas__c2d_put_image_data_dirty_sx, $v__f_canvas__c2d_put_image_data_dirty_sy, $v__f_canvas__c2d_put_image_data_dirty_sw, $v__f_canvas__c2d_put_image_data_dirty_sh, $hostWhere) { return R.hostCall("c2d_put_image_data_dirty", [$v__f_canvas__c2d_put_image_data_dirty_c, $v__f_canvas__c2d_put_image_data_dirty_d, $v__f_canvas__c2d_put_image_data_dirty_x, $v__f_canvas__c2d_put_image_data_dirty_y, $v__f_canvas__c2d_put_image_data_dirty_sx, $v__f_canvas__c2d_put_image_data_dirty_sy, $v__f_canvas__c2d_put_image_data_dirty_sw, $v__f_canvas__c2d_put_image_data_dirty_sh], ["int32","int32","int32","int32","int32","int32","int32","int32"], "unit", $hostWhere ?? $w562); }
function $f_canvas__c2d_font_load($v__f_canvas__c2d_font_load_family, $v__f_canvas__c2d_font_load_url, $hostWhere) { return R.hostCall("c2d_font_load", [$v__f_canvas__c2d_font_load_family, $v__f_canvas__c2d_font_load_url], ["string","string"], "int32", $hostWhere ?? $w563); }
function $f_canvas__c2d_font_status($v__f_canvas__c2d_font_status_h, $hostWhere) { return R.hostCall("c2d_font_status", [$v__f_canvas__c2d_font_status_h], ["int32"], "string", $hostWhere ?? $w564); }
function $f_canvas__c2d_font_on_load($v__f_canvas__c2d_font_on_load_h, $v__f_canvas__c2d_font_on_load_f, $hostWhere) { return R.hostCall("c2d_font_on_load", [$v__f_canvas__c2d_font_on_load_h, $v__f_canvas__c2d_font_on_load_f], ["int32","callback:unit"], "unit", $hostWhere ?? $w565); }
function $f_canvas__c2d_fonts_ready($hostWhere) { return R.hostCall("c2d_fonts_ready", [], [], "bool", $hostWhere ?? $w566); }
function $f_canvas__c2d_on($v__f_canvas__c2d_on_c, $v__f_canvas__c2d_on_name, $v__f_canvas__c2d_on_f, $hostWhere) { return R.hostCall("c2d_on", [$v__f_canvas__c2d_on_c, $v__f_canvas__c2d_on_name, $v__f_canvas__c2d_on_f], ["int32","string","callback:unit"], "unit", $hostWhere ?? $w567); }
function $f_canvas__c2d_ev_num($v__f_canvas__c2d_ev_num_c, $v__f_canvas__c2d_ev_num_k, $hostWhere) { return R.hostCall("c2d_ev_num", [$v__f_canvas__c2d_ev_num_c, $v__f_canvas__c2d_ev_num_k], ["int32","string"], "float64", $hostWhere ?? $w568); }
function $f_canvas__c2d_ev_str($v__f_canvas__c2d_ev_str_c, $v__f_canvas__c2d_ev_str_k, $hostWhere) { return R.hostCall("c2d_ev_str", [$v__f_canvas__c2d_ev_str_c, $v__f_canvas__c2d_ev_str_k], ["int32","string"], "string", $hostWhere ?? $w569); }
function $f_canvas__c2d_raf($v__f_canvas__c2d_raf_f, $hostWhere) { return R.hostCall("c2d_raf", [$v__f_canvas__c2d_raf_f], ["callback:float64"], "int32", $hostWhere ?? $w570); }
function $f_canvas__c2d_cancel_raf($v__f_canvas__c2d_cancel_raf_id, $hostWhere) { return R.hostCall("c2d_cancel_raf", [$v__f_canvas__c2d_cancel_raf_id], ["int32"], "unit", $hostWhere ?? $w571); }
function $f_canvas__c2d_now($hostWhere) { return R.hostCall("c2d_now", [], [], "float64", $hostWhere ?? $w572); }
function $f_canvas__c2d_web_node($v__f_canvas__c2d_web_node_c, $hostWhere) { return R.hostCall("c2d_web_node", [$v__f_canvas__c2d_web_node_c], ["int32"], "int32", $hostWhere ?? $w573); }
function $f_canvas__create($v__f_canvas__create_w, $v__f_canvas__create_h) {
  if (++R.calls.depth > 10000) R.stackTrap($w575);
  R.calls.last = $w575;
  try {
    return $f_canvas__c2d_create($v__f_canvas__create_w, $v__f_canvas__create_h, $w574);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__create_with($v__f_canvas__create_with_w, $v__f_canvas__create_with_h, $v__f_canvas__create_with_alpha, $v__f_canvas__create_with_will_read) {
  if (++R.calls.depth > 10000) R.stackTrap($w577);
  R.calls.last = $w577;
  try {
    return $f_canvas__c2d_create_ex($v__f_canvas__create_with_w, $v__f_canvas__create_with_h, $v__f_canvas__create_with_alpha, $v__f_canvas__create_with_will_read, $w576);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__mount($v__f_canvas__mount_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w579);
  R.calls.last = $w579;
  try {
    $f_canvas__ui_append(0n, $v__f_canvas__mount_c, $w578);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__node($v__f_canvas__node_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w581);
  R.calls.last = $w581;
  try {
    return R.struct("web::Node", { h: $f_canvas__c2d_web_node($v__f_canvas__node_c, $w580) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__mount_in($v__f_canvas__mount_in_parent, $v__f_canvas__mount_in_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w583);
  R.calls.last = $w583;
  try {
    $f_canvas__ui_append($v__f_canvas__mount_in_parent, $v__f_canvas__mount_in_c, $w582);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__style($v__f_canvas__style_c, $v__f_canvas__style_name, $v__f_canvas__style_value) {
  if (++R.calls.depth > 10000) R.stackTrap($w585);
  R.calls.last = $w585;
  try {
    $f_canvas__ui_set_style($v__f_canvas__style_c, $v__f_canvas__style_name, $v__f_canvas__style_value, $w584);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__release($v__f_canvas__release_h) {
  if (++R.calls.depth > 10000) R.stackTrap($w587);
  R.calls.last = $w587;
  try {
    $f_canvas__c2d_release($v__f_canvas__release_h, $w586);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__width($v__f_canvas__width_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w589);
  R.calls.last = $w589;
  try {
    return $f_canvas__c2d_width($v__f_canvas__width_c, $w588);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__height($v__f_canvas__height_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w591);
  R.calls.last = $w591;
  try {
    return $f_canvas__c2d_height($v__f_canvas__height_c, $w590);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__resize($v__f_canvas__resize_c, $v__f_canvas__resize_w, $v__f_canvas__resize_h) {
  if (++R.calls.depth > 10000) R.stackTrap($w593);
  R.calls.last = $w593;
  try {
    $f_canvas__c2d_resize($v__f_canvas__resize_c, $v__f_canvas__resize_w, $v__f_canvas__resize_h, $w592);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__device_pixel_ratio() {
  if (++R.calls.depth > 10000) R.stackTrap($w595);
  R.calls.last = $w595;
  try {
    return $f_canvas__c2d_dpr($w594);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__to_data_url($v__f_canvas__to_data_url_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w597);
  R.calls.last = $w597;
  try {
    return $f_canvas__c2d_to_data_url($v__f_canvas__to_data_url_c, "image/png", 1, $w596);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__to_data_url_as($v__f_canvas__to_data_url_as_c, $v__f_canvas__to_data_url_as_mime, $v__f_canvas__to_data_url_as_quality) {
  if (++R.calls.depth > 10000) R.stackTrap($w599);
  R.calls.last = $w599;
  try {
    return $f_canvas__c2d_to_data_url($v__f_canvas__to_data_url_as_c, $v__f_canvas__to_data_url_as_mime, $v__f_canvas__to_data_url_as_quality, $w598);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__save($v__f_canvas__save_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w601);
  R.calls.last = $w601;
  try {
    $f_canvas__c2d_save($v__f_canvas__save_c, $w600);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__restore($v__f_canvas__restore_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w603);
  R.calls.last = $w603;
  try {
    $f_canvas__c2d_restore($v__f_canvas__restore_c, $w602);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__reset($v__f_canvas__reset_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w605);
  R.calls.last = $w605;
  try {
    $f_canvas__c2d_reset($v__f_canvas__reset_c, $w604);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__scale($v__f_canvas__scale_c, $v__f_canvas__scale_x, $v__f_canvas__scale_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w607);
  R.calls.last = $w607;
  try {
    $f_canvas__c2d_scale($v__f_canvas__scale_c, $v__f_canvas__scale_x, $v__f_canvas__scale_y, $w606);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__rotate($v__f_canvas__rotate_c, $v__f_canvas__rotate_radians) {
  if (++R.calls.depth > 10000) R.stackTrap($w609);
  R.calls.last = $w609;
  try {
    $f_canvas__c2d_rotate($v__f_canvas__rotate_c, $v__f_canvas__rotate_radians, $w608);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__translate($v__f_canvas__translate_c, $v__f_canvas__translate_x, $v__f_canvas__translate_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w611);
  R.calls.last = $w611;
  try {
    $f_canvas__c2d_translate($v__f_canvas__translate_c, $v__f_canvas__translate_x, $v__f_canvas__translate_y, $w610);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__transform($v__f_canvas__transform_c, $v__f_canvas__transform_a, $v__f_canvas__transform_b, $v__f_canvas__transform_cc, $v__f_canvas__transform_d, $v__f_canvas__transform_e, $v__f_canvas__transform_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w613);
  R.calls.last = $w613;
  try {
    $f_canvas__c2d_transform($v__f_canvas__transform_c, $v__f_canvas__transform_a, $v__f_canvas__transform_b, $v__f_canvas__transform_cc, $v__f_canvas__transform_d, $v__f_canvas__transform_e, $v__f_canvas__transform_f, $w612);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_transform($v__f_canvas__set_transform_c, $v__f_canvas__set_transform_a, $v__f_canvas__set_transform_b, $v__f_canvas__set_transform_cc, $v__f_canvas__set_transform_d, $v__f_canvas__set_transform_e, $v__f_canvas__set_transform_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w615);
  R.calls.last = $w615;
  try {
    $f_canvas__c2d_set_transform($v__f_canvas__set_transform_c, $v__f_canvas__set_transform_a, $v__f_canvas__set_transform_b, $v__f_canvas__set_transform_cc, $v__f_canvas__set_transform_d, $v__f_canvas__set_transform_e, $v__f_canvas__set_transform_f, $w614);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__reset_transform($v__f_canvas__reset_transform_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w617);
  R.calls.last = $w617;
  try {
    $f_canvas__c2d_reset_transform($v__f_canvas__reset_transform_c, $w616);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__get_transform($v__f_canvas__get_transform_c, $v__f_canvas__get_transform_i) {
  if (++R.calls.depth > 10000) R.stackTrap($w619);
  R.calls.last = $w619;
  try {
    return $f_canvas__c2d_get_transform($v__f_canvas__get_transform_c, $v__f_canvas__get_transform_i, $w618);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_fill($v__f_canvas__set_fill_c, $v__f_canvas__set_fill_css) {
  if (++R.calls.depth > 10000) R.stackTrap($w621);
  R.calls.last = $w621;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_fill_c, "fillStyle", $v__f_canvas__set_fill_css, $w620);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_stroke($v__f_canvas__set_stroke_c, $v__f_canvas__set_stroke_css) {
  if (++R.calls.depth > 10000) R.stackTrap($w623);
  R.calls.last = $w623;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_stroke_c, "strokeStyle", $v__f_canvas__set_stroke_css, $w622);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_fill_gradient($v__f_canvas__set_fill_gradient_c, $v__f_canvas__set_fill_gradient_g) {
  if (++R.calls.depth > 10000) R.stackTrap($w625);
  R.calls.last = $w625;
  try {
    $f_canvas__c2d_set_fill_gradient($v__f_canvas__set_fill_gradient_c, $v__f_canvas__set_fill_gradient_g, $w624);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_stroke_gradient($v__f_canvas__set_stroke_gradient_c, $v__f_canvas__set_stroke_gradient_g) {
  if (++R.calls.depth > 10000) R.stackTrap($w627);
  R.calls.last = $w627;
  try {
    $f_canvas__c2d_set_stroke_gradient($v__f_canvas__set_stroke_gradient_c, $v__f_canvas__set_stroke_gradient_g, $w626);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_fill_pattern($v__f_canvas__set_fill_pattern_c, $v__f_canvas__set_fill_pattern_p) {
  if (++R.calls.depth > 10000) R.stackTrap($w629);
  R.calls.last = $w629;
  try {
    $f_canvas__c2d_set_fill_pattern($v__f_canvas__set_fill_pattern_c, $v__f_canvas__set_fill_pattern_p, $w628);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_stroke_pattern($v__f_canvas__set_stroke_pattern_c, $v__f_canvas__set_stroke_pattern_p) {
  if (++R.calls.depth > 10000) R.stackTrap($w631);
  R.calls.last = $w631;
  try {
    $f_canvas__c2d_set_stroke_pattern($v__f_canvas__set_stroke_pattern_c, $v__f_canvas__set_stroke_pattern_p, $w630);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_alpha($v__f_canvas__set_alpha_c, $v__f_canvas__set_alpha_a) {
  if (++R.calls.depth > 10000) R.stackTrap($w633);
  R.calls.last = $w633;
  try {
    $f_canvas__c2d_set_num($v__f_canvas__set_alpha_c, "globalAlpha", $v__f_canvas__set_alpha_a, $w632);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__alpha($v__f_canvas__alpha_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w635);
  R.calls.last = $w635;
  try {
    return $f_canvas__c2d_get_num($v__f_canvas__alpha_c, "globalAlpha", $w634);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_composite($v__f_canvas__set_composite_c, $v__f_canvas__set_composite_op) {
  if (++R.calls.depth > 10000) R.stackTrap($w637);
  R.calls.last = $w637;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_composite_c, "globalCompositeOperation", $v__f_canvas__set_composite_op, $w636);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__composite($v__f_canvas__composite_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w639);
  R.calls.last = $w639;
  try {
    return $f_canvas__c2d_get_str($v__f_canvas__composite_c, "globalCompositeOperation", $w638);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_line_width($v__f_canvas__set_line_width_c, $v__f_canvas__set_line_width_w) {
  if (++R.calls.depth > 10000) R.stackTrap($w641);
  R.calls.last = $w641;
  try {
    $f_canvas__c2d_set_num($v__f_canvas__set_line_width_c, "lineWidth", $v__f_canvas__set_line_width_w, $w640);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__line_width($v__f_canvas__line_width_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w643);
  R.calls.last = $w643;
  try {
    return $f_canvas__c2d_get_num($v__f_canvas__line_width_c, "lineWidth", $w642);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_line_cap($v__f_canvas__set_line_cap_c, $v__f_canvas__set_line_cap_cap) {
  if (++R.calls.depth > 10000) R.stackTrap($w645);
  R.calls.last = $w645;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_line_cap_c, "lineCap", $v__f_canvas__set_line_cap_cap, $w644);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_line_join($v__f_canvas__set_line_join_c, $v__f_canvas__set_line_join_join) {
  if (++R.calls.depth > 10000) R.stackTrap($w647);
  R.calls.last = $w647;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_line_join_c, "lineJoin", $v__f_canvas__set_line_join_join, $w646);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_miter_limit($v__f_canvas__set_miter_limit_c, $v__f_canvas__set_miter_limit_v) {
  if (++R.calls.depth > 10000) R.stackTrap($w649);
  R.calls.last = $w649;
  try {
    $f_canvas__c2d_set_num($v__f_canvas__set_miter_limit_c, "miterLimit", $v__f_canvas__set_miter_limit_v, $w648);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_line_dash($v__f_canvas__set_line_dash_c, $v__f_canvas__set_line_dash_csv) {
  if (++R.calls.depth > 10000) R.stackTrap($w651);
  R.calls.last = $w651;
  try {
    $f_canvas__c2d_set_line_dash($v__f_canvas__set_line_dash_c, $v__f_canvas__set_line_dash_csv, $w650);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__line_dash($v__f_canvas__line_dash_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w653);
  R.calls.last = $w653;
  try {
    return $f_canvas__c2d_get_line_dash($v__f_canvas__line_dash_c, $w652);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_line_dash_offset($v__f_canvas__set_line_dash_offset_c, $v__f_canvas__set_line_dash_offset_v) {
  if (++R.calls.depth > 10000) R.stackTrap($w655);
  R.calls.last = $w655;
  try {
    $f_canvas__c2d_set_num($v__f_canvas__set_line_dash_offset_c, "lineDashOffset", $v__f_canvas__set_line_dash_offset_v, $w654);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_shadow($v__f_canvas__set_shadow_c, $v__f_canvas__set_shadow_css, $v__f_canvas__set_shadow_blur, $v__f_canvas__set_shadow_dx, $v__f_canvas__set_shadow_dy) {
  if (++R.calls.depth > 10000) R.stackTrap($w660);
  R.calls.last = $w660;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_shadow_c, "shadowColor", $v__f_canvas__set_shadow_css, $w656);
    $f_canvas__c2d_set_num($v__f_canvas__set_shadow_c, "shadowBlur", $v__f_canvas__set_shadow_blur, $w657);
    $f_canvas__c2d_set_num($v__f_canvas__set_shadow_c, "shadowOffsetX", $v__f_canvas__set_shadow_dx, $w658);
    $f_canvas__c2d_set_num($v__f_canvas__set_shadow_c, "shadowOffsetY", $v__f_canvas__set_shadow_dy, $w659);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__clear_shadow($v__f_canvas__clear_shadow_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w665);
  R.calls.last = $w665;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__clear_shadow_c, "shadowColor", "rgba(0,0,0,0)", $w661);
    $f_canvas__c2d_set_num($v__f_canvas__clear_shadow_c, "shadowBlur", 0, $w662);
    $f_canvas__c2d_set_num($v__f_canvas__clear_shadow_c, "shadowOffsetX", 0, $w663);
    $f_canvas__c2d_set_num($v__f_canvas__clear_shadow_c, "shadowOffsetY", 0, $w664);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_smoothing($v__f_canvas__set_smoothing_c, $v__f_canvas__set_smoothing_on) {
  if (++R.calls.depth > 10000) R.stackTrap($w667);
  R.calls.last = $w667;
  try {
    $f_canvas__c2d_set_bool($v__f_canvas__set_smoothing_c, "imageSmoothingEnabled", $v__f_canvas__set_smoothing_on, $w666);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_smoothing_quality($v__f_canvas__set_smoothing_quality_c, $v__f_canvas__set_smoothing_quality_q) {
  if (++R.calls.depth > 10000) R.stackTrap($w669);
  R.calls.last = $w669;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_smoothing_quality_c, "imageSmoothingQuality", $v__f_canvas__set_smoothing_quality_q, $w668);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_filter($v__f_canvas__set_filter_c, $v__f_canvas__set_filter_css) {
  if (++R.calls.depth > 10000) R.stackTrap($w671);
  R.calls.last = $w671;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_filter_c, "filter", $v__f_canvas__set_filter_css, $w670);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__clear_rect($v__f_canvas__clear_rect_c, $v__f_canvas__clear_rect_x, $v__f_canvas__clear_rect_y, $v__f_canvas__clear_rect_w, $v__f_canvas__clear_rect_h) {
  if (++R.calls.depth > 10000) R.stackTrap($w673);
  R.calls.last = $w673;
  try {
    $f_canvas__c2d_clear_rect($v__f_canvas__clear_rect_c, $v__f_canvas__clear_rect_x, $v__f_canvas__clear_rect_y, $v__f_canvas__clear_rect_w, $v__f_canvas__clear_rect_h, $w672);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__fill_rect($v__f_canvas__fill_rect_c, $v__f_canvas__fill_rect_x, $v__f_canvas__fill_rect_y, $v__f_canvas__fill_rect_w, $v__f_canvas__fill_rect_h) {
  if (++R.calls.depth > 10000) R.stackTrap($w675);
  R.calls.last = $w675;
  try {
    $f_canvas__c2d_fill_rect($v__f_canvas__fill_rect_c, $v__f_canvas__fill_rect_x, $v__f_canvas__fill_rect_y, $v__f_canvas__fill_rect_w, $v__f_canvas__fill_rect_h, $w674);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__stroke_rect($v__f_canvas__stroke_rect_c, $v__f_canvas__stroke_rect_x, $v__f_canvas__stroke_rect_y, $v__f_canvas__stroke_rect_w, $v__f_canvas__stroke_rect_h) {
  if (++R.calls.depth > 10000) R.stackTrap($w677);
  R.calls.last = $w677;
  try {
    $f_canvas__c2d_stroke_rect($v__f_canvas__stroke_rect_c, $v__f_canvas__stroke_rect_x, $v__f_canvas__stroke_rect_y, $v__f_canvas__stroke_rect_w, $v__f_canvas__stroke_rect_h, $w676);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__clear($v__f_canvas__clear_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w684);
  R.calls.last = $w684;
  try {
    $f_canvas__c2d_save($v__f_canvas__clear_c, $w678);
    $f_canvas__c2d_reset_transform($v__f_canvas__clear_c, $w679);
    $f_canvas__c2d_clear_rect($v__f_canvas__clear_c, 0, 0, R.castToFloat($f_canvas__c2d_width($v__f_canvas__clear_c, $w680), "float64"), R.castToFloat($f_canvas__c2d_height($v__f_canvas__clear_c, $w681), "float64"), $w682);
    $f_canvas__c2d_restore($v__f_canvas__clear_c, $w683);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__fill_all($v__f_canvas__fill_all_c, $v__f_canvas__fill_all_css) {
  if (++R.calls.depth > 10000) R.stackTrap($w692);
  R.calls.last = $w692;
  try {
    $f_canvas__c2d_save($v__f_canvas__fill_all_c, $w685);
    $f_canvas__c2d_reset_transform($v__f_canvas__fill_all_c, $w686);
    $f_canvas__c2d_set_str($v__f_canvas__fill_all_c, "fillStyle", $v__f_canvas__fill_all_css, $w687);
    $f_canvas__c2d_fill_rect($v__f_canvas__fill_all_c, 0, 0, R.castToFloat($f_canvas__c2d_width($v__f_canvas__fill_all_c, $w688), "float64"), R.castToFloat($f_canvas__c2d_height($v__f_canvas__fill_all_c, $w689), "float64"), $w690);
    $f_canvas__c2d_restore($v__f_canvas__fill_all_c, $w691);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__begin_path($v__f_canvas__begin_path_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w694);
  R.calls.last = $w694;
  try {
    $f_canvas__c2d_begin_path($v__f_canvas__begin_path_c, $w693);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__close_path($v__f_canvas__close_path_t) {
  if (++R.calls.depth > 10000) R.stackTrap($w696);
  R.calls.last = $w696;
  try {
    $f_canvas__c2d_close_path($v__f_canvas__close_path_t, $w695);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__move_to($v__f_canvas__move_to_t, $v__f_canvas__move_to_x, $v__f_canvas__move_to_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w698);
  R.calls.last = $w698;
  try {
    $f_canvas__c2d_move_to($v__f_canvas__move_to_t, $v__f_canvas__move_to_x, $v__f_canvas__move_to_y, $w697);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__line_to($v__f_canvas__line_to_t, $v__f_canvas__line_to_x, $v__f_canvas__line_to_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w700);
  R.calls.last = $w700;
  try {
    $f_canvas__c2d_line_to($v__f_canvas__line_to_t, $v__f_canvas__line_to_x, $v__f_canvas__line_to_y, $w699);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__bezier_to($v__f_canvas__bezier_to_t, $v__f_canvas__bezier_to_x1, $v__f_canvas__bezier_to_y1, $v__f_canvas__bezier_to_x2, $v__f_canvas__bezier_to_y2, $v__f_canvas__bezier_to_x, $v__f_canvas__bezier_to_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w702);
  R.calls.last = $w702;
  try {
    $f_canvas__c2d_bezier_to($v__f_canvas__bezier_to_t, $v__f_canvas__bezier_to_x1, $v__f_canvas__bezier_to_y1, $v__f_canvas__bezier_to_x2, $v__f_canvas__bezier_to_y2, $v__f_canvas__bezier_to_x, $v__f_canvas__bezier_to_y, $w701);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__quad_to($v__f_canvas__quad_to_t, $v__f_canvas__quad_to_x1, $v__f_canvas__quad_to_y1, $v__f_canvas__quad_to_x, $v__f_canvas__quad_to_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w704);
  R.calls.last = $w704;
  try {
    $f_canvas__c2d_quad_to($v__f_canvas__quad_to_t, $v__f_canvas__quad_to_x1, $v__f_canvas__quad_to_y1, $v__f_canvas__quad_to_x, $v__f_canvas__quad_to_y, $w703);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__arc($v__f_canvas__arc_t, $v__f_canvas__arc_x, $v__f_canvas__arc_y, $v__f_canvas__arc_r, $v__f_canvas__arc_from, $v__f_canvas__arc_to) {
  if (++R.calls.depth > 10000) R.stackTrap($w706);
  R.calls.last = $w706;
  try {
    $f_canvas__c2d_arc($v__f_canvas__arc_t, $v__f_canvas__arc_x, $v__f_canvas__arc_y, $v__f_canvas__arc_r, $v__f_canvas__arc_from, $v__f_canvas__arc_to, false, $w705);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__arc_ccw($v__f_canvas__arc_ccw_t, $v__f_canvas__arc_ccw_x, $v__f_canvas__arc_ccw_y, $v__f_canvas__arc_ccw_r, $v__f_canvas__arc_ccw_from, $v__f_canvas__arc_ccw_to) {
  if (++R.calls.depth > 10000) R.stackTrap($w708);
  R.calls.last = $w708;
  try {
    $f_canvas__c2d_arc($v__f_canvas__arc_ccw_t, $v__f_canvas__arc_ccw_x, $v__f_canvas__arc_ccw_y, $v__f_canvas__arc_ccw_r, $v__f_canvas__arc_ccw_from, $v__f_canvas__arc_ccw_to, true, $w707);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__arc_to($v__f_canvas__arc_to_t, $v__f_canvas__arc_to_x1, $v__f_canvas__arc_to_y1, $v__f_canvas__arc_to_x2, $v__f_canvas__arc_to_y2, $v__f_canvas__arc_to_r) {
  if (++R.calls.depth > 10000) R.stackTrap($w710);
  R.calls.last = $w710;
  try {
    $f_canvas__c2d_arc_to($v__f_canvas__arc_to_t, $v__f_canvas__arc_to_x1, $v__f_canvas__arc_to_y1, $v__f_canvas__arc_to_x2, $v__f_canvas__arc_to_y2, $v__f_canvas__arc_to_r, $w709);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__ellipse($v__f_canvas__ellipse_t, $v__f_canvas__ellipse_x, $v__f_canvas__ellipse_y, $v__f_canvas__ellipse_rx, $v__f_canvas__ellipse_ry, $v__f_canvas__ellipse_rotation, $v__f_canvas__ellipse_from, $v__f_canvas__ellipse_to) {
  if (++R.calls.depth > 10000) R.stackTrap($w712);
  R.calls.last = $w712;
  try {
    $f_canvas__c2d_ellipse($v__f_canvas__ellipse_t, $v__f_canvas__ellipse_x, $v__f_canvas__ellipse_y, $v__f_canvas__ellipse_rx, $v__f_canvas__ellipse_ry, $v__f_canvas__ellipse_rotation, $v__f_canvas__ellipse_from, $v__f_canvas__ellipse_to, false, $w711);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__rect($v__f_canvas__rect_t, $v__f_canvas__rect_x, $v__f_canvas__rect_y, $v__f_canvas__rect_w, $v__f_canvas__rect_h) {
  if (++R.calls.depth > 10000) R.stackTrap($w714);
  R.calls.last = $w714;
  try {
    $f_canvas__c2d_rect($v__f_canvas__rect_t, $v__f_canvas__rect_x, $v__f_canvas__rect_y, $v__f_canvas__rect_w, $v__f_canvas__rect_h, $w713);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__round_rect($v__f_canvas__round_rect_t, $v__f_canvas__round_rect_x, $v__f_canvas__round_rect_y, $v__f_canvas__round_rect_w, $v__f_canvas__round_rect_h, $v__f_canvas__round_rect_r) {
  if (++R.calls.depth > 10000) R.stackTrap($w716);
  R.calls.last = $w716;
  try {
    $f_canvas__c2d_round_rect($v__f_canvas__round_rect_t, $v__f_canvas__round_rect_x, $v__f_canvas__round_rect_y, $v__f_canvas__round_rect_w, $v__f_canvas__round_rect_h, $v__f_canvas__round_rect_r, $w715);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__circle($v__f_canvas__circle_t, $v__f_canvas__circle_x, $v__f_canvas__circle_y, $v__f_canvas__circle_r) {
  if (++R.calls.depth > 10000) R.stackTrap($w720);
  R.calls.last = $w720;
  try {
    $f_canvas__c2d_move_to($v__f_canvas__circle_t, ($v__f_canvas__circle_x + $v__f_canvas__circle_r), $v__f_canvas__circle_y, $w717);
    $f_canvas__c2d_arc($v__f_canvas__circle_t, $v__f_canvas__circle_x, $v__f_canvas__circle_y, $v__f_canvas__circle_r, 0, $c_canvas__TAU, false, $w718);
    $f_canvas__c2d_close_path($v__f_canvas__circle_t, $w719);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__fill($v__f_canvas__fill_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w722);
  R.calls.last = $w722;
  try {
    $f_canvas__c2d_fill($v__f_canvas__fill_c, "nonzero", $w721);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__fill_evenodd($v__f_canvas__fill_evenodd_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w724);
  R.calls.last = $w724;
  try {
    $f_canvas__c2d_fill($v__f_canvas__fill_evenodd_c, "evenodd", $w723);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__stroke($v__f_canvas__stroke_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w726);
  R.calls.last = $w726;
  try {
    $f_canvas__c2d_stroke($v__f_canvas__stroke_c, $w725);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__clip($v__f_canvas__clip_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w728);
  R.calls.last = $w728;
  try {
    $f_canvas__c2d_clip($v__f_canvas__clip_c, "nonzero", $w727);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__clip_evenodd($v__f_canvas__clip_evenodd_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w730);
  R.calls.last = $w730;
  try {
    $f_canvas__c2d_clip($v__f_canvas__clip_evenodd_c, "evenodd", $w729);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__fill_path($v__f_canvas__fill_path_c, $v__f_canvas__fill_path_p) {
  if (++R.calls.depth > 10000) R.stackTrap($w732);
  R.calls.last = $w732;
  try {
    $f_canvas__c2d_fill_path($v__f_canvas__fill_path_c, $v__f_canvas__fill_path_p, "nonzero", $w731);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__fill_path_evenodd($v__f_canvas__fill_path_evenodd_c, $v__f_canvas__fill_path_evenodd_p) {
  if (++R.calls.depth > 10000) R.stackTrap($w734);
  R.calls.last = $w734;
  try {
    $f_canvas__c2d_fill_path($v__f_canvas__fill_path_evenodd_c, $v__f_canvas__fill_path_evenodd_p, "evenodd", $w733);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__stroke_path($v__f_canvas__stroke_path_c, $v__f_canvas__stroke_path_p) {
  if (++R.calls.depth > 10000) R.stackTrap($w736);
  R.calls.last = $w736;
  try {
    $f_canvas__c2d_stroke_path($v__f_canvas__stroke_path_c, $v__f_canvas__stroke_path_p, $w735);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__clip_path($v__f_canvas__clip_path_c, $v__f_canvas__clip_path_p) {
  if (++R.calls.depth > 10000) R.stackTrap($w738);
  R.calls.last = $w738;
  try {
    $f_canvas__c2d_clip_path($v__f_canvas__clip_path_c, $v__f_canvas__clip_path_p, "nonzero", $w737);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__in_path($v__f_canvas__in_path_c, $v__f_canvas__in_path_x, $v__f_canvas__in_path_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w740);
  R.calls.last = $w740;
  try {
    return $f_canvas__c2d_in_path($v__f_canvas__in_path_c, $v__f_canvas__in_path_x, $v__f_canvas__in_path_y, "nonzero", $w739);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__path_contains($v__f_canvas__path_contains_c, $v__f_canvas__path_contains_p, $v__f_canvas__path_contains_x, $v__f_canvas__path_contains_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w742);
  R.calls.last = $w742;
  try {
    return $f_canvas__c2d_in_path_p($v__f_canvas__path_contains_c, $v__f_canvas__path_contains_p, $v__f_canvas__path_contains_x, $v__f_canvas__path_contains_y, "nonzero", $w741);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__in_stroke($v__f_canvas__in_stroke_c, $v__f_canvas__in_stroke_x, $v__f_canvas__in_stroke_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w744);
  R.calls.last = $w744;
  try {
    return $f_canvas__c2d_in_stroke($v__f_canvas__in_stroke_c, $v__f_canvas__in_stroke_x, $v__f_canvas__in_stroke_y, $w743);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__path_in_stroke($v__f_canvas__path_in_stroke_c, $v__f_canvas__path_in_stroke_p, $v__f_canvas__path_in_stroke_x, $v__f_canvas__path_in_stroke_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w746);
  R.calls.last = $w746;
  try {
    return $f_canvas__c2d_in_stroke_p($v__f_canvas__path_in_stroke_c, $v__f_canvas__path_in_stroke_p, $v__f_canvas__path_in_stroke_x, $v__f_canvas__path_in_stroke_y, $w745);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__path_new() {
  if (++R.calls.depth > 10000) R.stackTrap($w748);
  R.calls.last = $w748;
  try {
    return $f_canvas__c2d_path_new($w747);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__path_from_svg($v__f_canvas__path_from_svg_d) {
  if (++R.calls.depth > 10000) R.stackTrap($w750);
  R.calls.last = $w750;
  try {
    return $f_canvas__c2d_path_from_svg($v__f_canvas__path_from_svg_d, $w749);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__path_add($v__f_canvas__path_add_p, $v__f_canvas__path_add_q) {
  if (++R.calls.depth > 10000) R.stackTrap($w752);
  R.calls.last = $w752;
  try {
    $f_canvas__c2d_path_add($v__f_canvas__path_add_p, $v__f_canvas__path_add_q, 1, 0, 0, 1, 0, 0, $w751);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__path_add_transformed($v__f_canvas__path_add_transformed_p, $v__f_canvas__path_add_transformed_q, $v__f_canvas__path_add_transformed_a, $v__f_canvas__path_add_transformed_b, $v__f_canvas__path_add_transformed_cc, $v__f_canvas__path_add_transformed_d, $v__f_canvas__path_add_transformed_e, $v__f_canvas__path_add_transformed_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w754);
  R.calls.last = $w754;
  try {
    $f_canvas__c2d_path_add($v__f_canvas__path_add_transformed_p, $v__f_canvas__path_add_transformed_q, $v__f_canvas__path_add_transformed_a, $v__f_canvas__path_add_transformed_b, $v__f_canvas__path_add_transformed_cc, $v__f_canvas__path_add_transformed_d, $v__f_canvas__path_add_transformed_e, $v__f_canvas__path_add_transformed_f, $w753);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__fill_circle($v__f_canvas__fill_circle_c, $v__f_canvas__fill_circle_x, $v__f_canvas__fill_circle_y, $v__f_canvas__fill_circle_r) {
  if (++R.calls.depth > 10000) R.stackTrap($w757);
  R.calls.last = $w757;
  try {
    $f_canvas__c2d_begin_path($v__f_canvas__fill_circle_c, $w755);
    $f_canvas__circle($v__f_canvas__fill_circle_c, $v__f_canvas__fill_circle_x, $v__f_canvas__fill_circle_y, $v__f_canvas__fill_circle_r);
    $f_canvas__c2d_fill($v__f_canvas__fill_circle_c, "nonzero", $w756);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__stroke_circle($v__f_canvas__stroke_circle_c, $v__f_canvas__stroke_circle_x, $v__f_canvas__stroke_circle_y, $v__f_canvas__stroke_circle_r) {
  if (++R.calls.depth > 10000) R.stackTrap($w760);
  R.calls.last = $w760;
  try {
    $f_canvas__c2d_begin_path($v__f_canvas__stroke_circle_c, $w758);
    $f_canvas__circle($v__f_canvas__stroke_circle_c, $v__f_canvas__stroke_circle_x, $v__f_canvas__stroke_circle_y, $v__f_canvas__stroke_circle_r);
    $f_canvas__c2d_stroke($v__f_canvas__stroke_circle_c, $w759);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__fill_round_rect($v__f_canvas__fill_round_rect_c, $v__f_canvas__fill_round_rect_x, $v__f_canvas__fill_round_rect_y, $v__f_canvas__fill_round_rect_w, $v__f_canvas__fill_round_rect_h, $v__f_canvas__fill_round_rect_r) {
  if (++R.calls.depth > 10000) R.stackTrap($w764);
  R.calls.last = $w764;
  try {
    $f_canvas__c2d_begin_path($v__f_canvas__fill_round_rect_c, $w761);
    $f_canvas__c2d_round_rect($v__f_canvas__fill_round_rect_c, $v__f_canvas__fill_round_rect_x, $v__f_canvas__fill_round_rect_y, $v__f_canvas__fill_round_rect_w, $v__f_canvas__fill_round_rect_h, $v__f_canvas__fill_round_rect_r, $w762);
    $f_canvas__c2d_fill($v__f_canvas__fill_round_rect_c, "nonzero", $w763);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__stroke_round_rect($v__f_canvas__stroke_round_rect_c, $v__f_canvas__stroke_round_rect_x, $v__f_canvas__stroke_round_rect_y, $v__f_canvas__stroke_round_rect_w, $v__f_canvas__stroke_round_rect_h, $v__f_canvas__stroke_round_rect_r) {
  if (++R.calls.depth > 10000) R.stackTrap($w768);
  R.calls.last = $w768;
  try {
    $f_canvas__c2d_begin_path($v__f_canvas__stroke_round_rect_c, $w765);
    $f_canvas__c2d_round_rect($v__f_canvas__stroke_round_rect_c, $v__f_canvas__stroke_round_rect_x, $v__f_canvas__stroke_round_rect_y, $v__f_canvas__stroke_round_rect_w, $v__f_canvas__stroke_round_rect_h, $v__f_canvas__stroke_round_rect_r, $w766);
    $f_canvas__c2d_stroke($v__f_canvas__stroke_round_rect_c, $w767);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__line($v__f_canvas__line_c, $v__f_canvas__line_x1, $v__f_canvas__line_y1, $v__f_canvas__line_x2, $v__f_canvas__line_y2) {
  if (++R.calls.depth > 10000) R.stackTrap($w773);
  R.calls.last = $w773;
  try {
    $f_canvas__c2d_begin_path($v__f_canvas__line_c, $w769);
    $f_canvas__c2d_move_to($v__f_canvas__line_c, $v__f_canvas__line_x1, $v__f_canvas__line_y1, $w770);
    $f_canvas__c2d_line_to($v__f_canvas__line_c, $v__f_canvas__line_x2, $v__f_canvas__line_y2, $w771);
    $f_canvas__c2d_stroke($v__f_canvas__line_c, $w772);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_font($v__f_canvas__set_font_c, $v__f_canvas__set_font_css) {
  if (++R.calls.depth > 10000) R.stackTrap($w775);
  R.calls.last = $w775;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_font_c, "font", $v__f_canvas__set_font_css, $w774);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__font($v__f_canvas__font_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w777);
  R.calls.last = $w777;
  try {
    return $f_canvas__c2d_get_str($v__f_canvas__font_c, "font", $w776);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_text_align($v__f_canvas__set_text_align_c, $v__f_canvas__set_text_align_v) {
  if (++R.calls.depth > 10000) R.stackTrap($w779);
  R.calls.last = $w779;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_text_align_c, "textAlign", $v__f_canvas__set_text_align_v, $w778);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_text_baseline($v__f_canvas__set_text_baseline_c, $v__f_canvas__set_text_baseline_v) {
  if (++R.calls.depth > 10000) R.stackTrap($w781);
  R.calls.last = $w781;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_text_baseline_c, "textBaseline", $v__f_canvas__set_text_baseline_v, $w780);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_text_direction($v__f_canvas__set_text_direction_c, $v__f_canvas__set_text_direction_v) {
  if (++R.calls.depth > 10000) R.stackTrap($w783);
  R.calls.last = $w783;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_text_direction_c, "direction", $v__f_canvas__set_text_direction_v, $w782);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_letter_spacing($v__f_canvas__set_letter_spacing_c, $v__f_canvas__set_letter_spacing_css) {
  if (++R.calls.depth > 10000) R.stackTrap($w785);
  R.calls.last = $w785;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_letter_spacing_c, "letterSpacing", $v__f_canvas__set_letter_spacing_css, $w784);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_word_spacing($v__f_canvas__set_word_spacing_c, $v__f_canvas__set_word_spacing_css) {
  if (++R.calls.depth > 10000) R.stackTrap($w787);
  R.calls.last = $w787;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_word_spacing_c, "wordSpacing", $v__f_canvas__set_word_spacing_css, $w786);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_font_kerning($v__f_canvas__set_font_kerning_c, $v__f_canvas__set_font_kerning_v) {
  if (++R.calls.depth > 10000) R.stackTrap($w789);
  R.calls.last = $w789;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_font_kerning_c, "fontKerning", $v__f_canvas__set_font_kerning_v, $w788);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_font_stretch($v__f_canvas__set_font_stretch_c, $v__f_canvas__set_font_stretch_v) {
  if (++R.calls.depth > 10000) R.stackTrap($w791);
  R.calls.last = $w791;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_font_stretch_c, "fontStretch", $v__f_canvas__set_font_stretch_v, $w790);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_font_variant_caps($v__f_canvas__set_font_variant_caps_c, $v__f_canvas__set_font_variant_caps_v) {
  if (++R.calls.depth > 10000) R.stackTrap($w793);
  R.calls.last = $w793;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_font_variant_caps_c, "fontVariantCaps", $v__f_canvas__set_font_variant_caps_v, $w792);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_text_rendering($v__f_canvas__set_text_rendering_c, $v__f_canvas__set_text_rendering_v) {
  if (++R.calls.depth > 10000) R.stackTrap($w795);
  R.calls.last = $w795;
  try {
    $f_canvas__c2d_set_str($v__f_canvas__set_text_rendering_c, "textRendering", $v__f_canvas__set_text_rendering_v, $w794);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__fill_text($v__f_canvas__fill_text_c, $v__f_canvas__fill_text_s, $v__f_canvas__fill_text_x, $v__f_canvas__fill_text_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w797);
  R.calls.last = $w797;
  try {
    $f_canvas__c2d_fill_text($v__f_canvas__fill_text_c, $v__f_canvas__fill_text_s, $v__f_canvas__fill_text_x, $v__f_canvas__fill_text_y, -1, $w796);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__stroke_text($v__f_canvas__stroke_text_c, $v__f_canvas__stroke_text_s, $v__f_canvas__stroke_text_x, $v__f_canvas__stroke_text_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w799);
  R.calls.last = $w799;
  try {
    $f_canvas__c2d_stroke_text($v__f_canvas__stroke_text_c, $v__f_canvas__stroke_text_s, $v__f_canvas__stroke_text_x, $v__f_canvas__stroke_text_y, -1, $w798);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__fill_text_max($v__f_canvas__fill_text_max_c, $v__f_canvas__fill_text_max_s, $v__f_canvas__fill_text_max_x, $v__f_canvas__fill_text_max_y, $v__f_canvas__fill_text_max_max_width) {
  if (++R.calls.depth > 10000) R.stackTrap($w801);
  R.calls.last = $w801;
  try {
    $f_canvas__c2d_fill_text($v__f_canvas__fill_text_max_c, $v__f_canvas__fill_text_max_s, $v__f_canvas__fill_text_max_x, $v__f_canvas__fill_text_max_y, $v__f_canvas__fill_text_max_max_width, $w800);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__stroke_text_max($v__f_canvas__stroke_text_max_c, $v__f_canvas__stroke_text_max_s, $v__f_canvas__stroke_text_max_x, $v__f_canvas__stroke_text_max_y, $v__f_canvas__stroke_text_max_max_width) {
  if (++R.calls.depth > 10000) R.stackTrap($w803);
  R.calls.last = $w803;
  try {
    $f_canvas__c2d_stroke_text($v__f_canvas__stroke_text_max_c, $v__f_canvas__stroke_text_max_s, $v__f_canvas__stroke_text_max_x, $v__f_canvas__stroke_text_max_y, $v__f_canvas__stroke_text_max_max_width, $w802);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__measure($v__f_canvas__measure_c, $v__f_canvas__measure_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w805);
  R.calls.last = $w805;
  try {
    return $f_canvas__c2d_measure($v__f_canvas__measure_c, $v__f_canvas__measure_s, $w804);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__metric($v__f_canvas__metric_c, $v__f_canvas__metric_name) {
  if (++R.calls.depth > 10000) R.stackTrap($w807);
  R.calls.last = $w807;
  try {
    return $f_canvas__c2d_metric($v__f_canvas__metric_c, $v__f_canvas__metric_name, $w806);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__font_load($v__f_canvas__font_load_family, $v__f_canvas__font_load_url) {
  if (++R.calls.depth > 10000) R.stackTrap($w809);
  R.calls.last = $w809;
  try {
    return $f_canvas__c2d_font_load($v__f_canvas__font_load_family, $v__f_canvas__font_load_url, $w808);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__font_status($v__f_canvas__font_status_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w811);
  R.calls.last = $w811;
  try {
    return $f_canvas__c2d_font_status($v__f_canvas__font_status_f, $w810);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__font_on_load($v__f_canvas__font_on_load_f, $v__f_canvas__font_on_load_then) {
  if (++R.calls.depth > 10000) R.stackTrap($w813);
  R.calls.last = $w813;
  try {
    $f_canvas__c2d_font_on_load($v__f_canvas__font_on_load_f, $v__f_canvas__font_on_load_then, $w812);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__fonts_ready() {
  if (++R.calls.depth > 10000) R.stackTrap($w815);
  R.calls.last = $w815;
  try {
    return $f_canvas__c2d_fonts_ready($w814);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__linear_gradient($v__f_canvas__linear_gradient_c, $v__f_canvas__linear_gradient_x0, $v__f_canvas__linear_gradient_y0, $v__f_canvas__linear_gradient_x1, $v__f_canvas__linear_gradient_y1) {
  if (++R.calls.depth > 10000) R.stackTrap($w817);
  R.calls.last = $w817;
  try {
    return $f_canvas__c2d_linear_gradient($v__f_canvas__linear_gradient_c, $v__f_canvas__linear_gradient_x0, $v__f_canvas__linear_gradient_y0, $v__f_canvas__linear_gradient_x1, $v__f_canvas__linear_gradient_y1, $w816);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__radial_gradient($v__f_canvas__radial_gradient_c, $v__f_canvas__radial_gradient_x0, $v__f_canvas__radial_gradient_y0, $v__f_canvas__radial_gradient_r0, $v__f_canvas__radial_gradient_x1, $v__f_canvas__radial_gradient_y1, $v__f_canvas__radial_gradient_r1) {
  if (++R.calls.depth > 10000) R.stackTrap($w819);
  R.calls.last = $w819;
  try {
    return $f_canvas__c2d_radial_gradient($v__f_canvas__radial_gradient_c, $v__f_canvas__radial_gradient_x0, $v__f_canvas__radial_gradient_y0, $v__f_canvas__radial_gradient_r0, $v__f_canvas__radial_gradient_x1, $v__f_canvas__radial_gradient_y1, $v__f_canvas__radial_gradient_r1, $w818);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__conic_gradient($v__f_canvas__conic_gradient_c, $v__f_canvas__conic_gradient_start, $v__f_canvas__conic_gradient_x, $v__f_canvas__conic_gradient_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w821);
  R.calls.last = $w821;
  try {
    return $f_canvas__c2d_conic_gradient($v__f_canvas__conic_gradient_c, $v__f_canvas__conic_gradient_start, $v__f_canvas__conic_gradient_x, $v__f_canvas__conic_gradient_y, $w820);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__color_stop($v__f_canvas__color_stop_g, $v__f_canvas__color_stop_offset, $v__f_canvas__color_stop_css) {
  if (++R.calls.depth > 10000) R.stackTrap($w823);
  R.calls.last = $w823;
  try {
    $f_canvas__c2d_gradient_stop($v__f_canvas__color_stop_g, $v__f_canvas__color_stop_offset, $v__f_canvas__color_stop_css, $w822);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__pattern($v__f_canvas__pattern_c, $v__f_canvas__pattern_src, $v__f_canvas__pattern_repeat) {
  if (++R.calls.depth > 10000) R.stackTrap($w825);
  R.calls.last = $w825;
  try {
    return $f_canvas__c2d_pattern($v__f_canvas__pattern_c, $v__f_canvas__pattern_src, $v__f_canvas__pattern_repeat, $w824);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__pattern_transform($v__f_canvas__pattern_transform_p, $v__f_canvas__pattern_transform_a, $v__f_canvas__pattern_transform_b, $v__f_canvas__pattern_transform_cc, $v__f_canvas__pattern_transform_d, $v__f_canvas__pattern_transform_e, $v__f_canvas__pattern_transform_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w827);
  R.calls.last = $w827;
  try {
    $f_canvas__c2d_pattern_transform($v__f_canvas__pattern_transform_p, $v__f_canvas__pattern_transform_a, $v__f_canvas__pattern_transform_b, $v__f_canvas__pattern_transform_cc, $v__f_canvas__pattern_transform_d, $v__f_canvas__pattern_transform_e, $v__f_canvas__pattern_transform_f, $w826);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__image_load($v__f_canvas__image_load_url) {
  if (++R.calls.depth > 10000) R.stackTrap($w829);
  R.calls.last = $w829;
  try {
    return $f_canvas__c2d_image_load($v__f_canvas__image_load_url, $w828);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__image_from_bytes($v__f_canvas__image_from_bytes_data, $v__f_canvas__image_from_bytes_mime) {
  if (++R.calls.depth > 10000) R.stackTrap($w831);
  R.calls.last = $w831;
  try {
    return $f_canvas__c2d_image_from_bytes($v__f_canvas__image_from_bytes_data, $v__f_canvas__image_from_bytes_mime, $w830);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__image_ready($v__f_canvas__image_ready_i) {
  if (++R.calls.depth > 10000) R.stackTrap($w833);
  R.calls.last = $w833;
  try {
    return $f_canvas__c2d_image_ready($v__f_canvas__image_ready_i, $w832);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__image_failed($v__f_canvas__image_failed_i) {
  if (++R.calls.depth > 10000) R.stackTrap($w835);
  R.calls.last = $w835;
  try {
    return $f_canvas__c2d_image_failed($v__f_canvas__image_failed_i, $w834);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__image_on_load($v__f_canvas__image_on_load_i, $v__f_canvas__image_on_load_then) {
  if (++R.calls.depth > 10000) R.stackTrap($w837);
  R.calls.last = $w837;
  try {
    $f_canvas__c2d_image_on_load($v__f_canvas__image_on_load_i, $v__f_canvas__image_on_load_then, $w836);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__image_width($v__f_canvas__image_width_i) {
  if (++R.calls.depth > 10000) R.stackTrap($w839);
  R.calls.last = $w839;
  try {
    return $f_canvas__c2d_image_width($v__f_canvas__image_width_i, $w838);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__image_height($v__f_canvas__image_height_i) {
  if (++R.calls.depth > 10000) R.stackTrap($w841);
  R.calls.last = $w841;
  try {
    return $f_canvas__c2d_image_height($v__f_canvas__image_height_i, $w840);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__draw_image($v__f_canvas__draw_image_c, $v__f_canvas__draw_image_src, $v__f_canvas__draw_image_x, $v__f_canvas__draw_image_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w843);
  R.calls.last = $w843;
  try {
    $f_canvas__c2d_draw_image($v__f_canvas__draw_image_c, $v__f_canvas__draw_image_src, $v__f_canvas__draw_image_x, $v__f_canvas__draw_image_y, $w842);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__draw_image_scaled($v__f_canvas__draw_image_scaled_c, $v__f_canvas__draw_image_scaled_src, $v__f_canvas__draw_image_scaled_x, $v__f_canvas__draw_image_scaled_y, $v__f_canvas__draw_image_scaled_w, $v__f_canvas__draw_image_scaled_h) {
  if (++R.calls.depth > 10000) R.stackTrap($w845);
  R.calls.last = $w845;
  try {
    $f_canvas__c2d_draw_image_scaled($v__f_canvas__draw_image_scaled_c, $v__f_canvas__draw_image_scaled_src, $v__f_canvas__draw_image_scaled_x, $v__f_canvas__draw_image_scaled_y, $v__f_canvas__draw_image_scaled_w, $v__f_canvas__draw_image_scaled_h, $w844);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__draw_image_sub($v__f_canvas__draw_image_sub_c, $v__f_canvas__draw_image_sub_src, $v__f_canvas__draw_image_sub_sx, $v__f_canvas__draw_image_sub_sy, $v__f_canvas__draw_image_sub_sw, $v__f_canvas__draw_image_sub_sh, $v__f_canvas__draw_image_sub_dx, $v__f_canvas__draw_image_sub_dy, $v__f_canvas__draw_image_sub_dw, $v__f_canvas__draw_image_sub_dh) {
  if (++R.calls.depth > 10000) R.stackTrap($w847);
  R.calls.last = $w847;
  try {
    $f_canvas__c2d_draw_image_sub($v__f_canvas__draw_image_sub_c, $v__f_canvas__draw_image_sub_src, $v__f_canvas__draw_image_sub_sx, $v__f_canvas__draw_image_sub_sy, $v__f_canvas__draw_image_sub_sw, $v__f_canvas__draw_image_sub_sh, $v__f_canvas__draw_image_sub_dx, $v__f_canvas__draw_image_sub_dy, $v__f_canvas__draw_image_sub_dw, $v__f_canvas__draw_image_sub_dh, $w846);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__get_image_data($v__f_canvas__get_image_data_c, $v__f_canvas__get_image_data_x, $v__f_canvas__get_image_data_y, $v__f_canvas__get_image_data_w, $v__f_canvas__get_image_data_h) {
  if (++R.calls.depth > 10000) R.stackTrap($w849);
  R.calls.last = $w849;
  try {
    return $f_canvas__c2d_get_image_data($v__f_canvas__get_image_data_c, $v__f_canvas__get_image_data_x, $v__f_canvas__get_image_data_y, $v__f_canvas__get_image_data_w, $v__f_canvas__get_image_data_h, $w848);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__image_data_new($v__f_canvas__image_data_new_w, $v__f_canvas__image_data_new_h) {
  if (++R.calls.depth > 10000) R.stackTrap($w851);
  R.calls.last = $w851;
  try {
    return $f_canvas__c2d_image_data_new($v__f_canvas__image_data_new_w, $v__f_canvas__image_data_new_h, $w850);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__image_data_width($v__f_canvas__image_data_width_d) {
  if (++R.calls.depth > 10000) R.stackTrap($w853);
  R.calls.last = $w853;
  try {
    return $f_canvas__c2d_image_data_width($v__f_canvas__image_data_width_d, $w852);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__image_data_height($v__f_canvas__image_data_height_d) {
  if (++R.calls.depth > 10000) R.stackTrap($w855);
  R.calls.last = $w855;
  try {
    return $f_canvas__c2d_image_data_height($v__f_canvas__image_data_height_d, $w854);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__pixel($v__f_canvas__pixel_d, $v__f_canvas__pixel_x, $v__f_canvas__pixel_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w857);
  R.calls.last = $w857;
  try {
    return $f_canvas__c2d_pixel($v__f_canvas__pixel_d, $v__f_canvas__pixel_x, $v__f_canvas__pixel_y, $w856);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__set_pixel($v__f_canvas__set_pixel_d, $v__f_canvas__set_pixel_x, $v__f_canvas__set_pixel_y, $v__f_canvas__set_pixel_rgba) {
  if (++R.calls.depth > 10000) R.stackTrap($w859);
  R.calls.last = $w859;
  try {
    $f_canvas__c2d_set_pixel($v__f_canvas__set_pixel_d, $v__f_canvas__set_pixel_x, $v__f_canvas__set_pixel_y, $v__f_canvas__set_pixel_rgba, $w858);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__image_data_bytes($v__f_canvas__image_data_bytes_d) {
  if (++R.calls.depth > 10000) R.stackTrap($w861);
  R.calls.last = $w861;
  try {
    return $f_canvas__c2d_image_data_bytes($v__f_canvas__image_data_bytes_d, $w860);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__image_data_set_bytes($v__f_canvas__image_data_set_bytes_d, $v__f_canvas__image_data_set_bytes_data) {
  if (++R.calls.depth > 10000) R.stackTrap($w863);
  R.calls.last = $w863;
  try {
    $f_canvas__c2d_image_data_set_bytes($v__f_canvas__image_data_set_bytes_d, $v__f_canvas__image_data_set_bytes_data, $w862);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__image_data_allocs() {
  if (++R.calls.depth > 10000) R.stackTrap($w866);
  R.calls.last = $w866;
  try {
    return R.fit($f_canvas__c2d_image_data_allocs($w864), "int64", $w865);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__put_image_data($v__f_canvas__put_image_data_c, $v__f_canvas__put_image_data_d, $v__f_canvas__put_image_data_x, $v__f_canvas__put_image_data_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w868);
  R.calls.last = $w868;
  try {
    $f_canvas__c2d_put_image_data($v__f_canvas__put_image_data_c, $v__f_canvas__put_image_data_d, $v__f_canvas__put_image_data_x, $v__f_canvas__put_image_data_y, $w867);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__put_image_data_part($v__f_canvas__put_image_data_part_c, $v__f_canvas__put_image_data_part_d, $v__f_canvas__put_image_data_part_x, $v__f_canvas__put_image_data_part_y, $v__f_canvas__put_image_data_part_sx, $v__f_canvas__put_image_data_part_sy, $v__f_canvas__put_image_data_part_sw, $v__f_canvas__put_image_data_part_sh) {
  if (++R.calls.depth > 10000) R.stackTrap($w870);
  R.calls.last = $w870;
  try {
    $f_canvas__c2d_put_image_data_dirty($v__f_canvas__put_image_data_part_c, $v__f_canvas__put_image_data_part_d, $v__f_canvas__put_image_data_part_x, $v__f_canvas__put_image_data_part_y, $v__f_canvas__put_image_data_part_sx, $v__f_canvas__put_image_data_part_sy, $v__f_canvas__put_image_data_part_sw, $v__f_canvas__put_image_data_part_sh, $w869);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__on($v__f_canvas__on_c, $v__f_canvas__on_name, $v__f_canvas__on_handler) {
  if (++R.calls.depth > 10000) R.stackTrap($w872);
  R.calls.last = $w872;
  try {
    $f_canvas__c2d_on($v__f_canvas__on_c, $v__f_canvas__on_name, $v__f_canvas__on_handler, $w871);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__ev_num($v__f_canvas__ev_num_c, $v__f_canvas__ev_num_k) {
  if (++R.calls.depth > 10000) R.stackTrap($w874);
  R.calls.last = $w874;
  try {
    return $f_canvas__c2d_ev_num($v__f_canvas__ev_num_c, $v__f_canvas__ev_num_k, $w873);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__ev_str($v__f_canvas__ev_str_c, $v__f_canvas__ev_str_k) {
  if (++R.calls.depth > 10000) R.stackTrap($w876);
  R.calls.last = $w876;
  try {
    return $f_canvas__c2d_ev_str($v__f_canvas__ev_str_c, $v__f_canvas__ev_str_k, $w875);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__request_frame($v__f_canvas__request_frame_frame) {
  if (++R.calls.depth > 10000) R.stackTrap($w878);
  R.calls.last = $w878;
  try {
    return $f_canvas__c2d_raf($v__f_canvas__request_frame_frame, $w877);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__cancel_frame($v__f_canvas__cancel_frame_id) {
  if (++R.calls.depth > 10000) R.stackTrap($w880);
  R.calls.last = $w880;
  try {
    $f_canvas__c2d_cancel_raf($v__f_canvas__cancel_frame_id, $w879);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__now() {
  if (++R.calls.depth > 10000) R.stackTrap($w882);
  R.calls.last = $w882;
  try {
    return $f_canvas__c2d_now($w881);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__rgb($v__f_canvas__rgb_r, $v__f_canvas__rgb_g, $v__f_canvas__rgb_b) {
  if (++R.calls.depth > 10000) R.stackTrap($w883);
  R.calls.last = $w883;
  try {
    return ("rgb(" + R.to_string($v__f_canvas__rgb_r) + ", " + R.to_string($v__f_canvas__rgb_g) + ", " + R.to_string($v__f_canvas__rgb_b) + ")");
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__rgba($v__f_canvas__rgba_r, $v__f_canvas__rgba_g, $v__f_canvas__rgba_b, $v__f_canvas__rgba_a) {
  if (++R.calls.depth > 10000) R.stackTrap($w884);
  R.calls.last = $w884;
  try {
    return ("rgba(" + R.to_string($v__f_canvas__rgba_r) + ", " + R.to_string($v__f_canvas__rgba_g) + ", " + R.to_string($v__f_canvas__rgba_b) + ", " + R.to_string($v__f_canvas__rgba_a) + ")");
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__hsl($v__f_canvas__hsl_h, $v__f_canvas__hsl_s, $v__f_canvas__hsl_l) {
  if (++R.calls.depth > 10000) R.stackTrap($w885);
  R.calls.last = $w885;
  try {
    return ("hsl(" + R.to_string($v__f_canvas__hsl_h) + " " + R.to_string($v__f_canvas__hsl_s) + "% " + R.to_string($v__f_canvas__hsl_l) + "%)");
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__hsla($v__f_canvas__hsla_h, $v__f_canvas__hsla_s, $v__f_canvas__hsla_l, $v__f_canvas__hsla_a) {
  if (++R.calls.depth > 10000) R.stackTrap($w886);
  R.calls.last = $w886;
  try {
    return ("hsl(" + R.to_string($v__f_canvas__hsla_h) + " " + R.to_string($v__f_canvas__hsla_s) + "% " + R.to_string($v__f_canvas__hsla_l) + "% / " + R.to_string($v__f_canvas__hsla_a) + ")");
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__ui_append($v__f_canvas__ui_append_parent, $v__f_canvas__ui_append_child, $hostWhere) { return R.hostCall("ui_append", [$v__f_canvas__ui_append_parent, $v__f_canvas__ui_append_child], ["int32","int32"], "unit", $hostWhere ?? $w887); }
function $f_canvas__ui_set_style($v__f_canvas__ui_set_style_h, $v__f_canvas__ui_set_style_name, $v__f_canvas__ui_set_style_value, $hostWhere) { return R.hostCall("ui_set_style", [$v__f_canvas__ui_set_style_h, $v__f_canvas__ui_set_style_name, $v__f_canvas__ui_set_style_value], ["int32","string","string"], "unit", $hostWhere ?? $w888); }
function $f_canvas__buffer_sink_simple() {
  if (++R.calls.depth > 10000) R.stackTrap($w890);
  R.calls.last = $w890;
  try {
    return R.globalRead($g_canvas__simple_sink_seen,"canvas::simple_sink_seen",$w889,$g_canvas__simple_sink_seen_ready);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__note_simple_sink($v__f_canvas__note_simple_sink_r) {
  if (++R.calls.depth > 10000) R.stackTrap($w894);
  R.calls.last = $w894;
  try {
    $g_canvas__simple_sink_seen = R.addB(R.globalRead($g_canvas__simple_sink_seen,"canvas::simple_sink_seen",$w891,$g_canvas__simple_sink_seen_ready), 1n, -9223372036854775808n, 9223372036854775807n, "int64", $w892);
    if (R.deepEq(R.globalRead($g_canvas__simple_sink_seen,"canvas::simple_sink_seen",$w893,$g_canvas__simple_sink_seen_ready), 1n)) {
        R.ioCall("io::eprint_line", [("canvas: the buffering sink drew through the reference path - it batches only at a whole-number device ratio, and this screen's ratio is " + R.to_string($v__f_canvas__note_simple_sink_r))]);
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__sink($v__f_canvas__sink_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w897);
  R.calls.last = $w897;
  try {
    let $v_1_w_87 = $f_canvas__c2d_width($v__f_canvas__sink_c, $w895);
    let $v_1_h_88 = $f_canvas__c2d_height($v__f_canvas__sink_c, $w896);
    return R.struct("canvas::Sink", { c: $v__f_canvas__sink_c, w: $v_1_w_87, h: $v_1_h_88, x0: 0n, y0: 0n, x1: $v_1_w_87, y1: $v_1_h_88 });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__sink_clip($v__f_canvas__sink_clip_s, $v__f_canvas__sink_clip_x, $v__f_canvas__sink_clip_y, $v__f_canvas__sink_clip_w, $v__f_canvas__sink_clip_h) {
  if (++R.calls.depth > 10000) R.stackTrap($w904);
  R.calls.last = $w904;
  try {
    let $v_1_x0_89 = Number($v__f_canvas__sink_clip_x);
    let $v_1_y0_90 = Number($v__f_canvas__sink_clip_y);
    let $v_1_x1_91 = R.ckN(Number($v__f_canvas__sink_clip_x) + Number($v__f_canvas__sink_clip_w), -2147483648, 2147483647, "int32", $w898);
    let $v_1_y1_92 = R.ckN(Number($v__f_canvas__sink_clip_y) + Number($v__f_canvas__sink_clip_h), -2147483648, 2147483647, "int32", $w899);
    if (($v_1_x0_89 < 0)) {
        $v_1_x0_89 = 0;
    }
    if (($v_1_y0_90 < 0)) {
        $v_1_y0_90 = 0;
    }
    if (($v_1_x1_91 > Number(R.readField(R.deref($v__f_canvas__sink_clip_s), "w", $w900)))) {
        $v_1_x1_91 = Number(R.readField(R.deref($v__f_canvas__sink_clip_s), "w", $w901));
    }
    if (($v_1_y1_92 > Number(R.readField(R.deref($v__f_canvas__sink_clip_s), "h", $w902)))) {
        $v_1_y1_92 = Number(R.readField(R.deref($v__f_canvas__sink_clip_s), "h", $w903));
    }
    R.deref($v__f_canvas__sink_clip_s).f.x0 = BigInt($v_1_x0_89);
    R.deref($v__f_canvas__sink_clip_s).f.y0 = BigInt($v_1_y0_90);
    R.deref($v__f_canvas__sink_clip_s).f.x1 = BigInt($v_1_x1_91);
    R.deref($v__f_canvas__sink_clip_s).f.y1 = BigInt($v_1_y1_92);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__css_of($v__f_canvas__css_of_color, $v__f_canvas__css_of_a) {
  if (++R.calls.depth > 10000) R.stackTrap($w914);
  R.calls.last = $w914;
  try {
    let $v_1_r_93 = Number(R.fit(R.intOp("&", R.intOp(">>", $v__f_canvas__css_of_color, 24n, "uint32", $w905), 255n, "uint32", $w906), "int32", $w907));
    let $v_1_g_94 = Number(R.fit(R.intOp("&", R.intOp(">>", $v__f_canvas__css_of_color, 16n, "uint32", $w908), 255n, "uint32", $w909), "int32", $w910));
    let $v_1_b_95 = Number(R.fit(R.intOp("&", R.intOp(">>", $v__f_canvas__css_of_color, 8n, "uint32", $w911), 255n, "uint32", $w912), "int32", $w913));
    return $f_canvas__rgba(BigInt($v_1_r_93), BigInt($v_1_g_94), BigInt($v_1_b_95), (R.castToFloat($v__f_canvas__css_of_a, "float64") / 255));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__row($v__f_canvas__row_s, $v__f_canvas__row_x, $v__f_canvas__row_y, $v__f_canvas__row_len, $v__f_canvas__row_color, $v__f_canvas__row_a) {
  if (++R.calls.depth > 10000) R.stackTrap($w927);
  R.calls.last = $w927;
  try {
    if ((($v__f_canvas__row_len <= 0n) || R.deepEq($v__f_canvas__row_a, 0n))) {
        return;
    }
    if ((($v__f_canvas__row_y < R.readField(R.deref($v__f_canvas__row_s), "y0", $w915)) || ($v__f_canvas__row_y >= R.readField(R.deref($v__f_canvas__row_s), "y1", $w916)))) {
        return;
    }
    let $v_1_xa_96 = Number($v__f_canvas__row_x);
    let $v_1_xb_97 = R.ckN(Number($v__f_canvas__row_x) + Number($v__f_canvas__row_len), -2147483648, 2147483647, "int32", $w917);
    if (($v_1_xa_96 < Number(R.readField(R.deref($v__f_canvas__row_s), "x0", $w918)))) {
        $v_1_xa_96 = Number(R.readField(R.deref($v__f_canvas__row_s), "x0", $w919));
    }
    if (($v_1_xb_97 > Number(R.readField(R.deref($v__f_canvas__row_s), "x1", $w920)))) {
        $v_1_xb_97 = Number(R.readField(R.deref($v__f_canvas__row_s), "x1", $w921));
    }
    if (($v_1_xb_97 <= $v_1_xa_96)) {
        return;
    }
    $f_canvas__c2d_set_str(R.readField(R.deref($v__f_canvas__row_s), "c", $w922), "fillStyle", $f_canvas__css_of($v__f_canvas__row_color, $v__f_canvas__row_a), $w923);
    $f_canvas__c2d_fill_rect(R.readField(R.deref($v__f_canvas__row_s), "c", $w924), R.castToFloat(BigInt($v_1_xa_96), "float64"), R.castToFloat($v__f_canvas__row_y, "float64"), R.castToFloat(BigInt(R.ckN($v_1_xb_97 - $v_1_xa_96, -2147483648, 2147483647, "int32", $w925)), "float64"), 1, $w926);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__s_plot($v__f_canvas__s_plot_s, $v__f_canvas__s_plot_x, $v__f_canvas__s_plot_y, $v__f_canvas__s_plot_color, $v__f_canvas__s_plot_cover) {
  if (++R.calls.depth > 10000) R.stackTrap($w939);
  R.calls.last = $w939;
  try {
    if (R.deepEq($v__f_canvas__s_plot_cover, 0n)) {
        return;
    }
    if ((((($v__f_canvas__s_plot_x < R.readField(R.deref($v__f_canvas__s_plot_s), "x0", $w928)) || ($v__f_canvas__s_plot_y < R.readField(R.deref($v__f_canvas__s_plot_s), "y0", $w929))) || ($v__f_canvas__s_plot_x >= R.readField(R.deref($v__f_canvas__s_plot_s), "x1", $w930))) || ($v__f_canvas__s_plot_y >= R.readField(R.deref($v__f_canvas__s_plot_s), "y1", $w931)))) {
        return;
    }
    let $v_1_a_98 = R.divN(R.ckN(R.mulN(Number($f_pixelsink__alpha($v__f_canvas__s_plot_color)), Number($v__f_canvas__s_plot_cover), 0, 4294967295, "uint32", $w932) + 127, 0, 4294967295, "uint32", $w933), 255, 0, 4294967295, "uint32", $w934);
    if (($v_1_a_98 === 0)) {
        return;
    }
    $f_canvas__c2d_set_str(R.readField(R.deref($v__f_canvas__s_plot_s), "c", $w935), "fillStyle", $f_canvas__css_of($v__f_canvas__s_plot_color, BigInt($v_1_a_98)), $w936);
    $f_canvas__c2d_fill_rect(R.readField(R.deref($v__f_canvas__s_plot_s), "c", $w937), R.castToFloat($v__f_canvas__s_plot_x, "float64"), R.castToFloat($v__f_canvas__s_plot_y, "float64"), 1, 1, $w938);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__over($v__f_canvas__over_dst, $v__f_canvas__over_src, $v__f_canvas__over_a) {
  if (++R.calls.depth > 10000) R.stackTrap($w969);
  R.calls.last = $w969;
  try {
    if (($v__f_canvas__over_a >= 255n)) {
        return R.intOp("|", $v__f_canvas__over_src, 255n, "uint32", $w940);
    }
    if (R.deepEq($v__f_canvas__over_a, 0n)) {
        return $v__f_canvas__over_dst;
    }
    let $v_1_ia_99 = R.ckN(255 - Number($v__f_canvas__over_a), 0, 4294967295, "uint32", $w941);
    let $v_1_dr_100 = ((Number(R.intOp(">>", $v__f_canvas__over_dst, 24n, "uint32", $w942)) & 255) >>> 0);
    let $v_1_dg_101 = ((Number(R.intOp(">>", $v__f_canvas__over_dst, 16n, "uint32", $w944)) & 255) >>> 0);
    let $v_1_db_102 = ((Number(R.intOp(">>", $v__f_canvas__over_dst, 8n, "uint32", $w946)) & 255) >>> 0);
    let $v_1_sr_103 = ((Number(R.intOp(">>", $v__f_canvas__over_src, 24n, "uint32", $w948)) & 255) >>> 0);
    let $v_1_sg_104 = ((Number(R.intOp(">>", $v__f_canvas__over_src, 16n, "uint32", $w950)) & 255) >>> 0);
    let $v_1_sb_105 = ((Number(R.intOp(">>", $v__f_canvas__over_src, 8n, "uint32", $w952)) & 255) >>> 0);
    return $f_pixelsink__rgba(BigInt(R.divN(R.ckN(R.ckN(R.mulN($v_1_sr_103, Number($v__f_canvas__over_a), 0, 4294967295, "uint32", $w954) + R.mulN($v_1_dr_100, $v_1_ia_99, 0, 4294967295, "uint32", $w955), 0, 4294967295, "uint32", $w956) + 127, 0, 4294967295, "uint32", $w957), 255, 0, 4294967295, "uint32", $w958)), BigInt(R.divN(R.ckN(R.ckN(R.mulN($v_1_sg_104, Number($v__f_canvas__over_a), 0, 4294967295, "uint32", $w959) + R.mulN($v_1_dg_101, $v_1_ia_99, 0, 4294967295, "uint32", $w960), 0, 4294967295, "uint32", $w961) + 127, 0, 4294967295, "uint32", $w962), 255, 0, 4294967295, "uint32", $w963)), BigInt(R.divN(R.ckN(R.ckN(R.mulN($v_1_sb_105, Number($v__f_canvas__over_a), 0, 4294967295, "uint32", $w964) + R.mulN($v_1_db_102, $v_1_ia_99, 0, 4294967295, "uint32", $w965), 0, 4294967295, "uint32", $w966) + 127, 0, 4294967295, "uint32", $w967), 255, 0, 4294967295, "uint32", $w968)), 255n);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__dlo($v__f_canvas__dlo_v, $v__f_canvas__dlo_r) {
  if (++R.calls.depth > 10000) R.stackTrap($w971);
  R.calls.last = $w971;
  try {
    return R.castFloatToInt((R.castToFloat($v__f_canvas__dlo_v, "float64") * $v__f_canvas__dlo_r), "int32", $w970);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__dhi($v__f_canvas__dhi_v, $v__f_canvas__dhi_r) {
  if (++R.calls.depth > 10000) R.stackTrap($w973);
  R.calls.last = $w973;
  try {
    return R.castFloatToInt(((R.castToFloat($v__f_canvas__dhi_v, "float64") * $v__f_canvas__dhi_r) + 0.5), "int32", $w972);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__buffer_sink_allocs() {
  if (++R.calls.depth > 10000) R.stackTrap($w975);
  R.calls.last = $w975;
  try {
    return R.globalRead($g_canvas__sink_allocs_seen,"canvas::sink_allocs_seen",$w974,$g_canvas__sink_allocs_seen_ready);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__buffer_for($v__f_canvas__buffer_for_c, $v__f_canvas__buffer_for_dw, $v__f_canvas__buffer_for_dh, $v__f_canvas__buffer_for_r) {
  if (++R.calls.depth > 10000) R.stackTrap($w994);
  R.calls.last = $w994;
  try {
    let $v__f_canvas__buffer_for_c_n = Number($v__f_canvas__buffer_for_c);
    let $v__f_canvas__buffer_for_dw_n = Number($v__f_canvas__buffer_for_dw);
    let $v__f_canvas__buffer_for_dh_n = Number($v__f_canvas__buffer_for_dh);
    let $v_1_rk_106 = R.castFloatToInt((($v__f_canvas__buffer_for_r * 1000) + 0.5), "int64", $w976);
    let $v_1_i_107 = 0n;
    while (($v_1_i_107 < R.vec_len(R.ref(() => $g_canvas__SINK_C, ($x) => { $g_canvas__SINK_C = $x; })))) {
      if (((((Number(R.indexGet(R.globalRead($g_canvas__SINK_C,"canvas::SINK_C",$w977,$g_canvas__SINK_C_ready), $v_1_i_107, $w978)) === $v__f_canvas__buffer_for_c_n) && (Number(R.indexGet(R.globalRead($g_canvas__SINK_W,"canvas::SINK_W",$w979,$g_canvas__SINK_W_ready), $v_1_i_107, $w980)) === $v__f_canvas__buffer_for_dw_n)) && (Number(R.indexGet(R.globalRead($g_canvas__SINK_H,"canvas::SINK_H",$w981,$g_canvas__SINK_H_ready), $v_1_i_107, $w982)) === $v__f_canvas__buffer_for_dh_n)) && R.deepEq(R.indexGet(R.globalRead($g_canvas__SINK_R,"canvas::SINK_R",$w983,$g_canvas__SINK_R_ready), $v_1_i_107, $w984), $v_1_rk_106))) {
          $f_canvas__c2d_get_image_data_into(BigInt($v__f_canvas__buffer_for_c_n), R.indexGet(R.globalRead($g_canvas__SINK_BUF,"canvas::SINK_BUF",$w985,$g_canvas__SINK_BUF_ready), $v_1_i_107, $w986), 0n, 0n, $w987);
          return R.indexGet(R.globalRead($g_canvas__SINK_BUF,"canvas::SINK_BUF",$w988,$g_canvas__SINK_BUF_ready), $v_1_i_107, $w989);
      }
      $v_1_i_107 = R.addB($v_1_i_107, 1n, 0n, 18446744073709551615n, "uint64", $w990);
    }
    let $v_1_d_108 = Number($f_canvas__c2d_get_image_data(BigInt($v__f_canvas__buffer_for_c_n), 0n, 0n, BigInt($v__f_canvas__buffer_for_dw_n), BigInt($v__f_canvas__buffer_for_dh_n), $w991));
    $g_canvas__sink_allocs_seen = R.addB(R.globalRead($g_canvas__sink_allocs_seen,"canvas::sink_allocs_seen",$w992,$g_canvas__sink_allocs_seen_ready), 1n, -9223372036854775808n, 9223372036854775807n, "int64", $w993);
    R.vec_push(R.ref(() => $g_canvas__SINK_C, ($x) => { $g_canvas__SINK_C = $x; }), BigInt($v__f_canvas__buffer_for_c_n));
    R.vec_push(R.ref(() => $g_canvas__SINK_BUF, ($x) => { $g_canvas__SINK_BUF = $x; }), BigInt($v_1_d_108));
    R.vec_push(R.ref(() => $g_canvas__SINK_W, ($x) => { $g_canvas__SINK_W = $x; }), BigInt($v__f_canvas__buffer_for_dw_n));
    R.vec_push(R.ref(() => $g_canvas__SINK_H, ($x) => { $g_canvas__SINK_H = $x; }), BigInt($v__f_canvas__buffer_for_dh_n));
    R.vec_push(R.ref(() => $g_canvas__SINK_R, ($x) => { $g_canvas__SINK_R = $x; }), $v_1_rk_106);
    return BigInt($v_1_d_108);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__buffer_sink($v__f_canvas__buffer_sink_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w999);
  R.calls.last = $w999;
  try {
    let $v_1_w_109 = $f_canvas__c2d_width($v__f_canvas__buffer_sink_c, $w995);
    let $v_1_h_110 = $f_canvas__c2d_height($v__f_canvas__buffer_sink_c, $w996);
    let $v_1_r_111 = $f_canvas__c2d_dpr($w997);
    let $v_1_ri_112 = Number(R.castFloatToInt(($v_1_r_111 + 0.5), "int32", $w998));
    if (((($v_1_ri_112 < 1) || (($v_1_r_111 - R.castToFloat(BigInt($v_1_ri_112), "float64")) > 0.001)) || ((R.castToFloat(BigInt($v_1_ri_112), "float64") - $v_1_r_111) > 0.001))) {
        $f_canvas__note_simple_sink($v_1_r_111);
        return R.struct("canvas::BufferSink", { c: $v__f_canvas__buffer_sink_c, w: $v_1_w_109, h: $v_1_h_110, x0: 0n, y0: 0n, x1: $v_1_w_109, y1: $v_1_h_110, r: 1, simple: true, inner: $f_canvas__sink($v__f_canvas__buffer_sink_c), buf: 0n, dx0: $v_1_w_109, dy0: $v_1_h_110, dx1: 0n, dy1: 0n });
    }
    let $v_1_dw_113 = Number($f_canvas__dhi($v_1_w_109, $v_1_r_111));
    let $v_1_dh_114 = Number($f_canvas__dhi($v_1_h_110, $v_1_r_111));
    let $v_1_d_115 = $f_canvas__buffer_for($v__f_canvas__buffer_sink_c, BigInt($v_1_dw_113), BigInt($v_1_dh_114), $v_1_r_111);
    return R.struct("canvas::BufferSink", { c: $v__f_canvas__buffer_sink_c, w: $v_1_w_109, h: $v_1_h_110, x0: 0n, y0: 0n, x1: $v_1_w_109, y1: $v_1_h_110, r: $v_1_r_111, simple: false, inner: $f_canvas__sink($v__f_canvas__buffer_sink_c), buf: $v_1_d_115, dx0: $v_1_w_109, dy0: $v_1_h_110, dx1: 0n, dy1: 0n });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__buffer_sink_clip($v__f_canvas__buffer_sink_clip_s, $v__f_canvas__buffer_sink_clip_x, $v__f_canvas__buffer_sink_clip_y, $v__f_canvas__buffer_sink_clip_w, $v__f_canvas__buffer_sink_clip_h) {
  if (++R.calls.depth > 10000) R.stackTrap($w1006);
  R.calls.last = $w1006;
  try {
    let $v_1_x0_116 = Number($v__f_canvas__buffer_sink_clip_x);
    let $v_1_y0_117 = Number($v__f_canvas__buffer_sink_clip_y);
    let $v_1_x1_118 = R.ckN(Number($v__f_canvas__buffer_sink_clip_x) + Number($v__f_canvas__buffer_sink_clip_w), -2147483648, 2147483647, "int32", $w1000);
    let $v_1_y1_119 = R.ckN(Number($v__f_canvas__buffer_sink_clip_y) + Number($v__f_canvas__buffer_sink_clip_h), -2147483648, 2147483647, "int32", $w1001);
    if (($v_1_x0_116 < 0)) {
        $v_1_x0_116 = 0;
    }
    if (($v_1_y0_117 < 0)) {
        $v_1_y0_117 = 0;
    }
    if (($v_1_x1_118 > Number(R.readField(R.deref($v__f_canvas__buffer_sink_clip_s), "w", $w1002)))) {
        $v_1_x1_118 = Number(R.readField(R.deref($v__f_canvas__buffer_sink_clip_s), "w", $w1003));
    }
    if (($v_1_y1_119 > Number(R.readField(R.deref($v__f_canvas__buffer_sink_clip_s), "h", $w1004)))) {
        $v_1_y1_119 = Number(R.readField(R.deref($v__f_canvas__buffer_sink_clip_s), "h", $w1005));
    }
    R.deref($v__f_canvas__buffer_sink_clip_s).f.x0 = BigInt($v_1_x0_116);
    R.deref($v__f_canvas__buffer_sink_clip_s).f.y0 = BigInt($v_1_y0_117);
    R.deref($v__f_canvas__buffer_sink_clip_s).f.x1 = BigInt($v_1_x1_118);
    R.deref($v__f_canvas__buffer_sink_clip_s).f.y1 = BigInt($v_1_y1_119);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__touch($v__f_canvas__touch_s, $v__f_canvas__touch_x, $v__f_canvas__touch_y, $v__f_canvas__touch_len) {
  if (++R.calls.depth > 10000) R.stackTrap($w1015);
  R.calls.last = $w1015;
  try {
    if (($v__f_canvas__touch_x < R.readField(R.deref($v__f_canvas__touch_s), "dx0", $w1007))) {
        R.deref($v__f_canvas__touch_s).f.dx0 = $v__f_canvas__touch_x;
    }
    if ((R.addB($v__f_canvas__touch_x, $v__f_canvas__touch_len, -2147483648n, 2147483647n, "int32", $w1008) > R.readField(R.deref($v__f_canvas__touch_s), "dx1", $w1009))) {
        R.deref($v__f_canvas__touch_s).f.dx1 = R.addB($v__f_canvas__touch_x, $v__f_canvas__touch_len, -2147483648n, 2147483647n, "int32", $w1010);
    }
    if (($v__f_canvas__touch_y < R.readField(R.deref($v__f_canvas__touch_s), "dy0", $w1011))) {
        R.deref($v__f_canvas__touch_s).f.dy0 = $v__f_canvas__touch_y;
    }
    if ((R.addB($v__f_canvas__touch_y, 1n, -2147483648n, 2147483647n, "int32", $w1012) > R.readField(R.deref($v__f_canvas__touch_s), "dy1", $w1013))) {
        R.deref($v__f_canvas__touch_s).f.dy1 = R.addB($v__f_canvas__touch_y, 1n, -2147483648n, 2147483647n, "int32", $w1014);
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_canvas__brow($v__f_canvas__brow_s, $v__f_canvas__brow_x, $v__f_canvas__brow_y, $v__f_canvas__brow_len, $v__f_canvas__brow_color, $v__f_canvas__brow_a) {
  if (++R.calls.depth > 10000) R.stackTrap($w1036);
  R.calls.last = $w1036;
  try {
    let $v__f_canvas__brow_x_n = Number($v__f_canvas__brow_x);
    let $v__f_canvas__brow_y_n = Number($v__f_canvas__brow_y);
    let $v__f_canvas__brow_len_n = Number($v__f_canvas__brow_len);
    let $v__f_canvas__brow_color_n = Number($v__f_canvas__brow_color);
    let $v__f_canvas__brow_a_n = Number($v__f_canvas__brow_a);
    if ((($v__f_canvas__brow_len_n <= 0) || ($v__f_canvas__brow_a_n === 0))) {
        return;
    }
    if ((($v__f_canvas__brow_y_n < Number(R.readField(R.deref($v__f_canvas__brow_s), "y0", $w1016))) || ($v__f_canvas__brow_y_n >= Number(R.readField(R.deref($v__f_canvas__brow_s), "y1", $w1017))))) {
        return;
    }
    let $v_1_xa_120 = $v__f_canvas__brow_x_n;
    let $v_1_xb_121 = R.ckN($v__f_canvas__brow_x_n + $v__f_canvas__brow_len_n, -2147483648, 2147483647, "int32", $w1018);
    if (($v_1_xa_120 < Number(R.readField(R.deref($v__f_canvas__brow_s), "x0", $w1019)))) {
        $v_1_xa_120 = Number(R.readField(R.deref($v__f_canvas__brow_s), "x0", $w1020));
    }
    if (($v_1_xb_121 > Number(R.readField(R.deref($v__f_canvas__brow_s), "x1", $w1021)))) {
        $v_1_xb_121 = Number(R.readField(R.deref($v__f_canvas__brow_s), "x1", $w1022));
    }
    if (($v_1_xb_121 <= $v_1_xa_120)) {
        return;
    }
    let $v_1_dya_122 = Number($f_canvas__dlo(BigInt($v__f_canvas__brow_y_n), R.readField(R.deref($v__f_canvas__brow_s), "r", $w1023)));
    let $v_1_dyb_123 = Number($f_canvas__dlo(BigInt(R.ckN($v__f_canvas__brow_y_n + 1, -2147483648, 2147483647, "int32", $w1024)), R.readField(R.deref($v__f_canvas__brow_s), "r", $w1025)));
    if (($v_1_dyb_123 <= $v_1_dya_122)) {
        $v_1_dyb_123 = R.ckN($v_1_dya_122 + 1, -2147483648, 2147483647, "int32", $w1026);
    }
    let $v_1_dxa_124 = Number($f_canvas__dlo(BigInt($v_1_xa_120), R.readField(R.deref($v__f_canvas__brow_s), "r", $w1027)));
    let $v_1_dxb_125 = Number($f_canvas__dlo(BigInt($v_1_xb_121), R.readField(R.deref($v__f_canvas__brow_s), "r", $w1028)));
    let $v_1_dy_126 = $v_1_dya_122;
    while (($v_1_dy_126 < $v_1_dyb_123)) {
      let $v_1_dx_127 = $v_1_dxa_124;
      while (($v_1_dx_127 < $v_1_dxb_125)) {
        $f_canvas__c2d_set_pixel(R.readField(R.deref($v__f_canvas__brow_s), "buf", $w1029), BigInt($v_1_dx_127), BigInt($v_1_dy_126), $f_canvas__over($f_canvas__c2d_pixel(R.readField(R.deref($v__f_canvas__brow_s), "buf", $w1030), BigInt($v_1_dx_127), BigInt($v_1_dy_126), $w1031), BigInt($v__f_canvas__brow_color_n), BigInt($v__f_canvas__brow_a_n)), $w1032);
        $v_1_dx_127 = R.ckN($v_1_dx_127 + 1, -2147483648, 2147483647, "int32", $w1033);
      }
      $v_1_dy_126 = R.ckN($v_1_dy_126 + 1, -2147483648, 2147483647, "int32", $w1034);
    }
    $f_canvas__touch($v__f_canvas__brow_s, BigInt($v_1_xa_120), BigInt($v__f_canvas__brow_y_n), BigInt(R.ckN($v_1_xb_121 - $v_1_xa_120, -2147483648, 2147483647, "int32", $w1035)));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_text__strip_prefix($v__f_text__strip_prefix_s, $v__f_text__strip_prefix_prefix) {
  if (++R.calls.depth > 10000) R.stackTrap($w1042);
  R.calls.last = $w1042;
  try {
    if (!(R.strCall("string::starts_with", [$v__f_text__strip_prefix_s, $v__f_text__strip_prefix_prefix], $w1037))) {
        return null;
    }
    let $v_1_rest_128 = R.clone(R.strCall("string::slice", [$v__f_text__strip_prefix_s, R.strCall("string::char_len", [$v__f_text__strip_prefix_prefix], $w1038), R.strCall("string::char_len", [$v__f_text__strip_prefix_s], $w1039)], $w1040));
    return (() => {   {
    const $match1 = R.deref($v_1_rest_128);
    if (($match1.tag === "Ok" && true)) {
      const $v_1_r_129 = $match1.vals[0];
        return $v_1_r_129;
    }
    else if (($match1.tag === "Err" && true)) {
      const $v_1_e_130 = $match1.vals[0];
        return "";
    }
    else { R.trap('internal', 'match fell through', $w1041); }
  } })();
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_text__strip_suffix($v__f_text__strip_suffix_s, $v__f_text__strip_suffix_suffix) {
  if (++R.calls.depth > 10000) R.stackTrap($w1049);
  R.calls.last = $w1049;
  try {
    if (!(R.strCall("string::ends_with", [$v__f_text__strip_suffix_s, $v__f_text__strip_suffix_suffix], $w1043))) {
        return null;
    }
    let $v_1_head_131 = R.clone(R.strCall("string::slice", [$v__f_text__strip_suffix_s, 0n, R.subB(R.strCall("string::char_len", [$v__f_text__strip_suffix_s], $w1044), R.strCall("string::char_len", [$v__f_text__strip_suffix_suffix], $w1045), 0n, 18446744073709551615n, "uint64", $w1046)], $w1047));
    return (() => {   {
    const $match1 = R.deref($v_1_head_131);
    if (($match1.tag === "Ok" && true)) {
      const $v_1_r_132 = $match1.vals[0];
        return $v_1_r_132;
    }
    else if (($match1.tag === "Err" && true)) {
      const $v_1_e_133 = $match1.vals[0];
        return "";
    }
    else { R.trap('internal', 'match fell through', $w1048); }
  } })();
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_text__split_once($v__f_text__split_once_s, $v__f_text__split_once_sep) {
  if (++R.calls.depth > 10000) R.stackTrap($w1059);
  R.calls.last = $w1059;
  try {
    if (R.strCall("string::is_empty", [$v__f_text__split_once_sep], $w1050)) {
        return null;
    }
    let $v_1_at_134 = R.propagate(R.strCall("string::find", [$v__f_text__split_once_s, $v__f_text__split_once_sep], $w1051));
    let $v_1_n_135 = R.strCall("string::char_len", [$v__f_text__split_once_s], $w1052);
    let $v_1_before_136 = R.clone(R.strCall("string::slice", [$v__f_text__split_once_s, 0n, $v_1_at_134], $w1053));
    let $v_1_after_137 = R.clone(R.strCall("string::slice", [$v__f_text__split_once_s, R.addB($v_1_at_134, R.strCall("string::char_len", [$v__f_text__split_once_sep], $w1054), 0n, 18446744073709551615n, "uint64", $w1055), $v_1_n_135], $w1056));
    let $v_1_b_140 = (() => {   {
    const $match1 = R.deref($v_1_before_136);
    if (($match1.tag === "Ok" && true)) {
      const $v_1_r_138 = $match1.vals[0];
        return $v_1_r_138;
    }
    else if (($match1.tag === "Err" && true)) {
      const $v_1_e_139 = $match1.vals[0];
        return "";
    }
    else { R.trap('internal', 'match fell through', $w1057); }
  } })();
    let $v_1_a_143 = (() => {   {
    const $match2 = R.deref($v_1_after_137);
    if (($match2.tag === "Ok" && true)) {
      const $v_1_r_141 = $match2.vals[0];
        return $v_1_r_141;
    }
    else if (($match2.tag === "Err" && true)) {
      const $v_1_e_142 = $match2.vals[0];
        return "";
    }
    else { R.trap('internal', 'match fell through', $w1058); }
  } })();
    return R.tuple([$v_1_b_140, $v_1_a_143]);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_text__rsplit_once($v__f_text__rsplit_once_s, $v__f_text__rsplit_once_sep) {
  if (++R.calls.depth > 10000) R.stackTrap($w1069);
  R.calls.last = $w1069;
  try {
    if (R.strCall("string::is_empty", [$v__f_text__rsplit_once_sep], $w1060)) {
        return null;
    }
    let $v_1_at_144 = R.propagate(R.strCall("string::rfind", [$v__f_text__rsplit_once_s, $v__f_text__rsplit_once_sep], $w1061));
    let $v_1_n_145 = R.strCall("string::char_len", [$v__f_text__rsplit_once_s], $w1062);
    let $v_1_before_146 = R.clone(R.strCall("string::slice", [$v__f_text__rsplit_once_s, 0n, $v_1_at_144], $w1063));
    let $v_1_after_147 = R.clone(R.strCall("string::slice", [$v__f_text__rsplit_once_s, R.addB($v_1_at_144, R.strCall("string::char_len", [$v__f_text__rsplit_once_sep], $w1064), 0n, 18446744073709551615n, "uint64", $w1065), $v_1_n_145], $w1066));
    let $v_1_b_150 = (() => {   {
    const $match1 = R.deref($v_1_before_146);
    if (($match1.tag === "Ok" && true)) {
      const $v_1_r_148 = $match1.vals[0];
        return $v_1_r_148;
    }
    else if (($match1.tag === "Err" && true)) {
      const $v_1_e_149 = $match1.vals[0];
        return "";
    }
    else { R.trap('internal', 'match fell through', $w1067); }
  } })();
    let $v_1_a_153 = (() => {   {
    const $match2 = R.deref($v_1_after_147);
    if (($match2.tag === "Ok" && true)) {
      const $v_1_r_151 = $match2.vals[0];
        return $v_1_r_151;
    }
    else if (($match2.tag === "Err" && true)) {
      const $v_1_e_152 = $match2.vals[0];
        return "";
    }
    else { R.trap('internal', 'match fell through', $w1068); }
  } })();
    return R.tuple([$v_1_b_150, $v_1_a_153]);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_text__is_blank($v__f_text__is_blank_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w1072);
  R.calls.last = $w1072;
  try {
    return R.strCall("string::is_empty", [R.strCall("string::trim", [$v__f_text__is_blank_s], $w1070)], $w1071);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_text__truncate($v__f_text__truncate_s, $v__f_text__truncate_n) {
  if (++R.calls.depth > 10000) R.stackTrap($w1076);
  R.calls.last = $w1076;
  try {
    let $v_1_len_154 = R.strCall("string::char_len", [$v__f_text__truncate_s], $w1073);
    if (($v__f_text__truncate_n >= $v_1_len_154)) {
        return $v__f_text__truncate_s;
    }
    let $v_1_r_155 = R.clone(R.strCall("string::slice", [$v__f_text__truncate_s, 0n, $v__f_text__truncate_n], $w1074));
    return (() => {   {
    const $match1 = R.deref($v_1_r_155);
    if (($match1.tag === "Ok" && true)) {
      const $v_1_t_156 = $match1.vals[0];
        return $v_1_t_156;
    }
    else if (($match1.tag === "Err" && true)) {
      const $v_1_e_157 = $match1.vals[0];
        return "";
    }
    else { R.trap('internal', 'match fell through', $w1075); }
  } })();
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_text__words($v__f_text__words_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w1083);
  R.calls.last = $w1083;
  try {
    let $v_1_out_158 = R.vec_new();
    let $v_1_cur_159 = "";
    let $v_1_cs_160 = R.strCall("string::chars", [$v__f_text__words_s], $w1077);
    let $v_1_i_161 = 0n;
    while (($v_1_i_161 < R.vec_len(R.ref(() => $v_1_cs_160, ($x) => { $v_1_cs_160 = $x; })))) {
      let $v_1_c_162 = R.indexGet($v_1_cs_160, $v_1_i_161, $w1078);
      if (R.strCall("string::is_whitespace", [$v_1_c_162], $w1079)) {
          if (!(R.strCall("string::is_empty", [$v_1_cur_159], $w1080))) {
              R.vec_push(R.ref(() => $v_1_out_158, ($x) => { $v_1_out_158 = $x; }), $v_1_cur_159);
              $v_1_cur_159 = "";
          }
      } else {
          $v_1_cur_159 = ($v_1_cur_159 + $v_1_c_162);
      }
      $v_1_i_161 = R.addB($v_1_i_161, 1n, 0n, 18446744073709551615n, "uint64", $w1081);
    }
    if (!(R.strCall("string::is_empty", [$v_1_cur_159], $w1082))) {
        R.vec_push(R.ref(() => $v_1_out_158, ($x) => { $v_1_out_158 = $x; }), $v_1_cur_159);
    }
    return $v_1_out_158;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_text__join_int($v__f_text__join_int_v, $v__f_text__join_int_sep) {
  if (++R.calls.depth > 10000) R.stackTrap($w1086);
  R.calls.last = $w1086;
  try {
    let $v_1_out_163 = "";
    let $v_1_i_164 = 0n;
    while (($v_1_i_164 < R.vec_len(R.ref(() => $v__f_text__join_int_v, ($x) => { $v__f_text__join_int_v = $x; })))) {
      if (($v_1_i_164 > 0n)) {
          $v_1_out_163 = ($v_1_out_163 + $v__f_text__join_int_sep);
      }
      $v_1_out_163 = ($v_1_out_163 + R.to_string(R.indexGet(R.deref($v__f_text__join_int_v), $v_1_i_164, $w1084)));
      $v_1_i_164 = R.addB($v_1_i_164, 1n, 0n, 18446744073709551615n, "uint64", $w1085);
    }
    return $v_1_out_163;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_header_bg() {
  if (++R.calls.depth > 10000) R.stackTrap($w1087);
  R.calls.last = $w1087;
  try {
    return "#1C5C3C";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_page_bg() {
  if (++R.calls.depth > 10000) R.stackTrap($w1088);
  R.calls.last = $w1088;
  try {
    return "#F4F1E8";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_card_bg() {
  if (++R.calls.depth > 10000) R.stackTrap($w1089);
  R.calls.last = $w1089;
  try {
    return "#FFFDF7";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_bought_bg() {
  if (++R.calls.depth > 10000) R.stackTrap($w1090);
  R.calls.last = $w1090;
  try {
    return "#EFECE1";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_ink() {
  if (++R.calls.depth > 10000) R.stackTrap($w1091);
  R.calls.last = $w1091;
  try {
    return "#1C1E1C";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_muted() {
  if (++R.calls.depth > 10000) R.stackTrap($w1092);
  R.calls.last = $w1092;
  try {
    return "#55594E";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_track() {
  if (++R.calls.depth > 10000) R.stackTrap($w1093);
  R.calls.last = $w1093;
  try {
    return "#E6E2D5";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_fill_col() {
  if (++R.calls.depth > 10000) R.stackTrap($w1094);
  R.calls.last = $w1094;
  try {
    return "#2C7A52";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_ring_col() {
  if (++R.calls.depth > 10000) R.stackTrap($w1095);
  R.calls.last = $w1095;
  try {
    return "#6F7869";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_strip_bg() {
  if (++R.calls.depth > 10000) R.stackTrap($w1096);
  R.calls.last = $w1096;
  try {
    return "#E6E1D2";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_field_bg() {
  if (++R.calls.depth > 10000) R.stackTrap($w1097);
  R.calls.last = $w1097;
  try {
    return "#FBF9F2";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_field_border() {
  if (++R.calls.depth > 10000) R.stackTrap($w1098);
  R.calls.last = $w1098;
  try {
    return "#857F6C";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_on_header() {
  if (++R.calls.depth > 10000) R.stackTrap($w1099);
  R.calls.last = $w1099;
  try {
    return "#FAF8F0";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_on_header_soft() {
  if (++R.calls.depth > 10000) R.stackTrap($w1100);
  R.calls.last = $w1100;
  try {
    return "#D6E6DA";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_hairline() {
  if (++R.calls.depth > 10000) R.stackTrap($w1101);
  R.calls.last = $w1101;
  try {
    return "#D6D1C2";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_face() {
  if (++R.calls.depth > 10000) R.stackTrap($w1102);
  R.calls.last = $w1102;
  try {
    return "'Noto Sans Arabic', system-ui, 'Segoe UI', sans-serif";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_ar_digit($v__f_ar_digit_d) {
  if (++R.calls.depth > 10000) R.stackTrap($w1103);
  R.calls.last = $w1103;
  try {
    if (R.deepEq($v__f_ar_digit_d, 0n)) {
        return "٠";
    }
    if (R.deepEq($v__f_ar_digit_d, 1n)) {
        return "١";
    }
    if (R.deepEq($v__f_ar_digit_d, 2n)) {
        return "٢";
    }
    if (R.deepEq($v__f_ar_digit_d, 3n)) {
        return "٣";
    }
    if (R.deepEq($v__f_ar_digit_d, 4n)) {
        return "٤";
    }
    if (R.deepEq($v__f_ar_digit_d, 5n)) {
        return "٥";
    }
    if (R.deepEq($v__f_ar_digit_d, 6n)) {
        return "٦";
    }
    if (R.deepEq($v__f_ar_digit_d, 7n)) {
        return "٧";
    }
    if (R.deepEq($v__f_ar_digit_d, 8n)) {
        return "٨";
    }
    return "٩";
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_ar_num($v__f_ar_num_n) {
  if (++R.calls.depth > 10000) R.stackTrap($w1106);
  R.calls.last = $w1106;
  try {
    if (R.deepEq($v__f_ar_num_n, 0n)) {
        return "٠";
    }
    let $v_1_v_165 = $v__f_ar_num_n;
    let $v_1_out_166 = "";
    while (($v_1_v_165 > 0n)) {
      $v_1_out_166 = ($f_ar_digit(R.remB($v_1_v_165, 10n, $w1104)) + $v_1_out_166);
      $v_1_v_165 = R.divB($v_1_v_165, 10n, -9223372036854775808n, 9223372036854775807n, "int64", $w1105);
    }
    return $v_1_out_166;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_two_digits($v__f_two_digits_cents) {
  if (++R.calls.depth > 10000) R.stackTrap($w1108);
  R.calls.last = $w1108;
  try {
    let $v_1_f_167 = R.remB($v__f_two_digits_cents, 100n, $w1107);
    if (($v_1_f_167 < 10n)) {
        return ("٠" + $f_ar_num($v_1_f_167));
    }
    return $f_ar_num($v_1_f_167);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_ar_grouped($v__f_ar_grouped_n) {
  if (++R.calls.depth > 10000) R.stackTrap($w1113);
  R.calls.last = $w1113;
  try {
    if (R.deepEq($v__f_ar_grouped_n, 0n)) {
        return "٠";
    }
    let $v_1_v_168 = $v__f_ar_grouped_n;
    let $v_1_out_169 = "";
    let $v_1_k_170 = 0n;
    while (($v_1_v_168 > 0n)) {
      if ((($v_1_k_170 > 0n) && R.deepEq(R.remB($v_1_k_170, 3n, $w1109), 0n))) {
          $v_1_out_169 = ("٬" + $v_1_out_169);
      }
      $v_1_out_169 = ($f_ar_digit(R.remB($v_1_v_168, 10n, $w1110)) + $v_1_out_169);
      $v_1_v_168 = R.divB($v_1_v_168, 10n, -9223372036854775808n, 9223372036854775807n, "int64", $w1111);
      $v_1_k_170 = R.addB($v_1_k_170, 1n, -9223372036854775808n, 9223372036854775807n, "int64", $w1112);
    }
    return $v_1_out_169;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_money($v__f_money_cents) {
  if (++R.calls.depth > 10000) R.stackTrap($w1115);
  R.calls.last = $w1115;
  try {
    let $v_1_whole_171 = R.divB($v__f_money_cents, 100n, -9223372036854775808n, 9223372036854775807n, "int64", $w1114);
    return ((($f_ar_grouped($v_1_whole_171) + ".") + $f_two_digits($v__f_money_cents)) + " ج.م");
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_total_cents() {
  if (++R.calls.depth > 10000) R.stackTrap($w1121);
  R.calls.last = $w1121;
  try {
    let $v_1_t_172 = 0n;
    let $v_1_i_173 = 0n;
    while (($v_1_i_173 < R.vec_len(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; })))) {
      $v_1_t_172 = R.addB($v_1_t_172, R.readField(R.indexGet(R.globalRead($g_g_items,"g_items",$w1116,$g_g_items_ready), $v_1_i_173, $w1117), "cents", $w1118), -9223372036854775808n, 9223372036854775807n, "int64", $w1119);
      $v_1_i_173 = R.addB($v_1_i_173, 1n, 0n, 18446744073709551615n, "uint64", $w1120);
    }
    return $v_1_t_172;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_bought_count() {
  if (++R.calls.depth > 10000) R.stackTrap($w1127);
  R.calls.last = $w1127;
  try {
    let $v_1_n_174 = 0n;
    let $v_1_i_175 = 0n;
    while (($v_1_i_175 < R.vec_len(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; })))) {
      if (R.readField(R.indexGet(R.globalRead($g_g_items,"g_items",$w1122,$g_g_items_ready), $v_1_i_175, $w1123), "bought", $w1124)) {
          $v_1_n_174 = R.addB($v_1_n_174, 1n, -9223372036854775808n, 9223372036854775807n, "int64", $w1125);
      }
      $v_1_i_175 = R.addB($v_1_i_175, 1n, 0n, 18446744073709551615n, "uint64", $w1126);
    }
    return $v_1_n_174;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_seed() {
  if (++R.calls.depth > 10000) R.stackTrap($w1128);
  R.calls.last = $w1128;
  try {
    R.vec_push(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; }), R.struct("Item", { name: "لبن", cents: 3200n, bought: false }));
    R.vec_push(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; }), R.struct("Item", { name: "طماطم", cents: 2000n, bought: false }));
    R.vec_push(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; }), R.struct("Item", { name: "فراخ كيلو", cents: 18000n, bought: false }));
    R.vec_push(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; }), R.struct("Item", { name: "شاي العروسة", cents: 4775n, bought: false }));
    R.vec_push(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; }), R.struct("Item", { name: "جبنة رومي", cents: 26000n, bought: false }));
    R.vec_push(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; }), R.struct("Item", { name: "عيش", cents: 1250n, bought: true }));
    R.vec_push(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; }), R.struct("Item", { name: "بيض", cents: 3200n, bought: true }));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_view_w() {
  if (++R.calls.depth > 10000) R.stackTrap($w1129);
  R.calls.last = $w1129;
  try {
    let $v_1_w_176 = $f_web__width();
    if (($v_1_w_176 < 280)) {
        $v_1_w_176 = 280;
    }
    return $v_1_w_176;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_view_h() {
  if (++R.calls.depth > 10000) R.stackTrap($w1130);
  R.calls.last = $w1130;
  try {
    let $v_1_h_177 = $f_web__height();
    if (($v_1_h_177 < 420)) {
        $v_1_h_177 = 420;
    }
    return $v_1_h_177;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_layout() {
  if (++R.calls.depth > 10000) R.stackTrap($w1133);
  R.calls.last = $w1133;
  try {
    $g_W = $f_view_w();
    $g_H = $f_view_h();
    $g_BAR_Y = (R.globalRead($g_H,"H",$w1131,$g_H_ready) - $c_BAR_H);
    $g_FIELD_Y = (R.globalRead($g_BAR_Y,"BAR_Y",$w1132,$g_BAR_Y_ready) + 14);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_row_h() {
  if (++R.calls.depth > 10000) R.stackTrap($w1134);
  R.calls.last = $w1134;
  try {
    return $c_ROW_H;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_list_bottom() {
  if (++R.calls.depth > 10000) R.stackTrap($w1136);
  R.calls.last = $w1136;
  try {
    return R.globalRead($g_BAR_Y,"BAR_Y",$w1135,$g_BAR_Y_ready);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_list_view_h() {
  if (++R.calls.depth > 10000) R.stackTrap($w1137);
  R.calls.last = $w1137;
  try {
    return ($f_list_bottom() - $c_LIST_TOP);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_row_top($v__f_row_top_i) {
  if (++R.calls.depth > 10000) R.stackTrap($w1139);
  R.calls.last = $w1139;
  try {
    return (($c_LIST_TOP + (R.castToFloat($v__f_row_top_i, "float64") * ($c_ROW_H + $c_ROW_GAP))) - R.globalRead($g_g_scroll,"g_scroll",$w1138,$g_g_scroll_ready));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_max_scroll() {
  if (++R.calls.depth > 10000) R.stackTrap($w1140);
  R.calls.last = $w1140;
  try {
    let $v_1_content_178 = ((R.castToFloat(R.vec_len(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; })), "float64") * ($c_ROW_H + $c_ROW_GAP)) - $c_ROW_GAP);
    let $v_1_m_179 = (($v_1_content_178 - $f_list_view_h()) + 8);
    if (($v_1_m_179 < 0)) {
        return 0;
    }
    return $v_1_m_179;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_ring_cx() {
  if (++R.calls.depth > 10000) R.stackTrap($w1142);
  R.calls.last = $w1142;
  try {
    return ((R.globalRead($g_W,"W",$w1141,$g_W_ready) - $c_MARGIN) - 23);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_del_cx() {
  if (++R.calls.depth > 10000) R.stackTrap($w1143);
  R.calls.last = $w1143;
  try {
    return ($c_MARGIN + 21);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_draw_header() {
  if (++R.calls.depth > 10000) R.stackTrap($w1148);
  R.calls.last = $w1148;
  try {
    let $v_1_c_180 = Number(R.globalRead($g_g_cv,"g_cv",$w1144,$g_g_cv_ready));
    $f_canvas__set_fill(BigInt($v_1_c_180), $f_header_bg());
    $f_canvas__fill_rect(BigInt($v_1_c_180), 0, 0, R.globalRead($g_W,"W",$w1145,$g_W_ready), $c_HEADER_H);
    $f_canvas__set_text_align(BigInt($v_1_c_180), "right");
    $f_canvas__set_text_baseline(BigInt($v_1_c_180), "alphabetic");
    $f_canvas__set_fill(BigInt($v_1_c_180), $f_on_header());
    $f_canvas__set_font(BigInt($v_1_c_180), ("700 28px " + $f_face()));
    $f_canvas__fill_text(BigInt($v_1_c_180), "قايمة البيت", (R.globalRead($g_W,"W",$w1146,$g_W_ready) - $c_MARGIN), 52);
    $f_canvas__set_fill(BigInt($v_1_c_180), $f_on_header_soft());
    $f_canvas__set_font(BigInt($v_1_c_180), ("400 16px " + $f_face()));
    $f_canvas__fill_text(BigInt($v_1_c_180), "مشتريات الأسبوع", (R.globalRead($g_W,"W",$w1147,$g_W_ready) - $c_MARGIN), 92);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_draw_card() {
  if (++R.calls.depth > 10000) R.stackTrap($w1154);
  R.calls.last = $w1154;
  try {
    let $v_1_c_181 = Number(R.globalRead($g_g_cv,"g_cv",$w1149,$g_g_cv_ready));
    $f_canvas__set_fill(BigInt($v_1_c_181), $f_card_bg());
    $f_canvas__fill_round_rect(BigInt($v_1_c_181), $c_MARGIN, $c_CARD_Y, (R.globalRead($g_W,"W",$w1150,$g_W_ready) - (2 * $c_MARGIN)), $c_CARD_H, $c_RADIUS);
    let $v_1_right_182 = ((R.globalRead($g_W,"W",$w1151,$g_W_ready) - $c_MARGIN) - 16);
    $f_canvas__set_text_align(BigInt($v_1_c_181), "right");
    $f_canvas__set_fill(BigInt($v_1_c_181), $f_muted());
    $f_canvas__set_font(BigInt($v_1_c_181), ("400 15px " + $f_face()));
    $f_canvas__fill_text(BigInt($v_1_c_181), "المجموع", $v_1_right_182, 148);
    $f_canvas__set_fill(BigInt($v_1_c_181), $f_ink());
    $f_canvas__set_font(BigInt($v_1_c_181), ("700 26px " + $f_face()));
    $f_canvas__fill_text(BigInt($v_1_c_181), $f_money($f_total_cents()), $v_1_right_182, 182);
    let $v_1_bx_183 = ($c_MARGIN + 16);
    let $v_1_bw_184 = ((R.globalRead($g_W,"W",$w1152,$g_W_ready) - (2 * $c_MARGIN)) - 32);
    let $v_1_n_185 = $f_bought_count();
    let $v_1_total_186 = R.fit(R.vec_len(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; })), "int64", $w1153);
    if (($v_1_total_186 > 0n)) {
        $f_canvas__set_fill(BigInt($v_1_c_181), $f_track());
        $f_canvas__fill_round_rect(BigInt($v_1_c_181), $v_1_bx_183, 194, $v_1_bw_184, 7, 3.5);
        if (($v_1_n_185 > 0n)) {
            let $v_3_fw_187 = (($v_1_bw_184 * R.castToFloat($v_1_n_185, "float64")) / R.castToFloat($v_1_total_186, "float64"));
            $f_canvas__set_fill(BigInt($v_1_c_181), $f_fill_col());
            $f_canvas__fill_round_rect(BigInt($v_1_c_181), (($v_1_bx_183 + $v_1_bw_184) - $v_3_fw_187), 194, $v_3_fw_187, 7, 3.5);
        }
        $f_canvas__set_fill(BigInt($v_1_c_181), $f_muted());
        $f_canvas__set_font(BigInt($v_1_c_181), ("400 12px " + $f_face()));
        $f_canvas__fill_text(BigInt($v_1_c_181), ((($f_ar_num($v_1_n_185) + " من ") + $f_ar_num($v_1_total_186)) + " اتشروا"), $v_1_right_182, 214);
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_draw_ring($v__f_draw_ring_cx, $v__f_draw_ring_cy) {
  if (++R.calls.depth > 10000) R.stackTrap($w1156);
  R.calls.last = $w1156;
  try {
    let $v_1_c_188 = Number(R.globalRead($g_g_cv,"g_cv",$w1155,$g_g_cv_ready));
    $f_canvas__set_stroke(BigInt($v_1_c_188), $f_ring_col());
    $f_canvas__set_line_width(BigInt($v_1_c_188), 2.5);
    $f_canvas__begin_path(BigInt($v_1_c_188));
    $f_canvas__arc(BigInt($v_1_c_188), $v__f_draw_ring_cx, $v__f_draw_ring_cy, 16, 0, $c_canvas__TAU);
    $f_canvas__stroke(BigInt($v_1_c_188));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_draw_check($v__f_draw_check_cx, $v__f_draw_check_cy) {
  if (++R.calls.depth > 10000) R.stackTrap($w1158);
  R.calls.last = $w1158;
  try {
    let $v_1_c_189 = Number(R.globalRead($g_g_cv,"g_cv",$w1157,$g_g_cv_ready));
    $f_canvas__set_fill(BigInt($v_1_c_189), $f_fill_col());
    $f_canvas__begin_path(BigInt($v_1_c_189));
    $f_canvas__arc(BigInt($v_1_c_189), $v__f_draw_check_cx, $v__f_draw_check_cy, 16, 0, $c_canvas__TAU);
    $f_canvas__fill(BigInt($v_1_c_189));
    $f_canvas__set_stroke(BigInt($v_1_c_189), "#FFFFFF");
    $f_canvas__set_line_width(BigInt($v_1_c_189), 2.5);
    $f_canvas__set_line_cap(BigInt($v_1_c_189), "round");
    $f_canvas__begin_path(BigInt($v_1_c_189));
    $f_canvas__move_to(BigInt($v_1_c_189), ($v__f_draw_check_cx - 6), ($v__f_draw_check_cy + 0.5));
    $f_canvas__line_to(BigInt($v_1_c_189), ($v__f_draw_check_cx - 2), ($v__f_draw_check_cy + 5));
    $f_canvas__line_to(BigInt($v_1_c_189), ($v__f_draw_check_cx + 6.5), ($v__f_draw_check_cy - 5));
    $f_canvas__stroke(BigInt($v_1_c_189));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_draw_row($v__f_draw_row_it, $v__f_draw_row_top, $v__f_draw_row_idx) {
  if (++R.calls.depth > 10000) R.stackTrap($w1173);
  R.calls.last = $w1173;
  try {
    let $v_1_c_190 = Number(R.globalRead($g_g_cv,"g_cv",$w1159,$g_g_cv_ready));
    let $v_1_cy_191 = ($v__f_draw_row_top + ($c_ROW_H / 2));
    let $v_1_dx_192 = 0;
    if ((R.deepEq(R.globalRead($g_g_open,"g_open",$w1160,$g_g_open_ready), $v__f_draw_row_idx) || R.deepEq(R.globalRead($g_g_drag_row,"g_drag_row",$w1161,$g_g_drag_row_ready), $v__f_draw_row_idx))) {
        $v_1_dx_192 = R.globalRead($g_g_dx,"g_dx",$w1162,$g_g_dx_ready);
    }
    if (($v_1_dx_192 > 0)) {
        $f_canvas__set_fill(BigInt($v_1_c_190), $f_strip_bg());
        $f_canvas__fill_round_rect(BigInt($v_1_c_190), $c_MARGIN, $v__f_draw_row_top, ($v_1_dx_192 + $c_RADIUS), $c_ROW_H, $c_RADIUS);
        $f_canvas__set_fill(BigInt($v_1_c_190), $f_muted());
        $f_canvas__set_text_align(BigInt($v_1_c_190), "center");
        $f_canvas__set_text_baseline(BigInt($v_1_c_190), "alphabetic");
        $f_canvas__set_font(BigInt($v_1_c_190), ("600 15px " + $f_face()));
        $f_canvas__fill_text(BigInt($v_1_c_190), "حذف", ($c_MARGIN + ($v_1_dx_192 / 2)), ($v_1_cy_191 + 5));
    }
    $f_canvas__save(BigInt($v_1_c_190));
    $f_canvas__begin_path(BigInt($v_1_c_190));
    $f_canvas__rect(BigInt($v_1_c_190), $c_MARGIN, $v__f_draw_row_top, (R.globalRead($g_W,"W",$w1163,$g_W_ready) - (2 * $c_MARGIN)), $c_ROW_H);
    $f_canvas__clip(BigInt($v_1_c_190));
    $f_canvas__set_fill(BigInt($v_1_c_190), (() => {   if (R.readField(R.deref($v__f_draw_row_it), "bought", $w1164)) {
      return $f_bought_bg();
  } else {
      return $f_card_bg();
  } })());
    $f_canvas__fill_round_rect(BigInt($v_1_c_190), ($c_MARGIN + $v_1_dx_192), $v__f_draw_row_top, (R.globalRead($g_W,"W",$w1165,$g_W_ready) - (2 * $c_MARGIN)), $c_ROW_H, $c_RADIUS);
    let $v_1_text_right_193 = (((R.globalRead($g_W,"W",$w1166,$g_W_ready) - $c_MARGIN) - 44) + $v_1_dx_192);
    $f_canvas__set_text_align(BigInt($v_1_c_190), "right");
    $f_canvas__set_text_baseline(BigInt($v_1_c_190), "alphabetic");
    $f_canvas__set_font(BigInt($v_1_c_190), ("700 17px " + $f_face()));
    $f_canvas__set_fill(BigInt($v_1_c_190), (() => {   if (R.readField(R.deref($v__f_draw_row_it), "bought", $w1167)) {
      return $f_muted();
  } else {
      return $f_ink();
  } })());
    $f_canvas__fill_text(BigInt($v_1_c_190), R.readField(R.deref($v__f_draw_row_it), "name", $w1168), $v_1_text_right_193, ($v__f_draw_row_top + 33));
    if (R.readField(R.deref($v__f_draw_row_it), "bought", $w1169)) {
        let $v_2_wname_194 = $f_canvas__measure(BigInt($v_1_c_190), R.readField(R.deref($v__f_draw_row_it), "name", $w1170));
        $f_canvas__set_stroke(BigInt($v_1_c_190), $f_muted());
        $f_canvas__set_line_width(BigInt($v_1_c_190), 1.5);
        $f_canvas__begin_path(BigInt($v_1_c_190));
        $f_canvas__move_to(BigInt($v_1_c_190), ($v_1_text_right_193 - $v_2_wname_194), ($v__f_draw_row_top + 27));
        $f_canvas__line_to(BigInt($v_1_c_190), $v_1_text_right_193, ($v__f_draw_row_top + 27));
        $f_canvas__stroke(BigInt($v_1_c_190));
    }
    $f_canvas__set_font(BigInt($v_1_c_190), ("400 12px " + $f_face()));
    $f_canvas__set_fill(BigInt($v_1_c_190), $f_muted());
    $f_canvas__fill_text(BigInt($v_1_c_190), $f_money(R.readField(R.deref($v__f_draw_row_it), "cents", $w1171)), $v_1_text_right_193, ($v__f_draw_row_top + 57));
    if (R.readField(R.deref($v__f_draw_row_it), "bought", $w1172)) {
        $f_draw_check(($f_ring_cx() + $v_1_dx_192), $v_1_cy_191);
    } else {
        $f_draw_ring(($f_ring_cx() + $v_1_dx_192), $v_1_cy_191);
    }
    $f_canvas__restore(BigInt($v_1_c_190));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_draw_list() {
  if (++R.calls.depth > 10000) R.stackTrap($w1181);
  R.calls.last = $w1181;
  try {
    let $v_1_c_195 = Number(R.globalRead($g_g_cv,"g_cv",$w1174,$g_g_cv_ready));
    $f_canvas__save(BigInt($v_1_c_195));
    $f_canvas__begin_path(BigInt($v_1_c_195));
    $f_canvas__rect(BigInt($v_1_c_195), 0, ($c_LIST_TOP - 2), R.globalRead($g_W,"W",$w1175,$g_W_ready), ($f_list_view_h() + 4));
    $f_canvas__clip(BigInt($v_1_c_195));
    let $v_1_i_196 = 0n;
    while (($v_1_i_196 < R.fit(R.vec_len(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; })), "int64", $w1176))) {
      let $v_1_top_197 = $f_row_top($v_1_i_196);
      if ((($v_1_top_197 < $f_list_bottom()) && (($v_1_top_197 + $c_ROW_H) > ($c_LIST_TOP - $c_ROW_H)))) {
          let $v_2_it_198 = R.clone(R.indexGet(R.globalRead($g_g_items,"g_items",$w1177,$g_g_items_ready), R.fit($v_1_i_196, "uint64", $w1178), $w1179));
          $f_draw_row(R.ref(() => $v_2_it_198, ($x) => { $v_2_it_198 = $x; }), $v_1_top_197, $v_1_i_196);
      }
      $v_1_i_196 = R.addB($v_1_i_196, 1n, -9223372036854775808n, 9223372036854775807n, "int64", $w1180);
    }
    $f_canvas__restore(BigInt($v_1_c_195));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_draw_bar() {
  if (++R.calls.depth > 10000) R.stackTrap($w1191);
  R.calls.last = $w1191;
  try {
    let $v_1_c_199 = Number(R.globalRead($g_g_cv,"g_cv",$w1182,$g_g_cv_ready));
    $f_canvas__set_fill(BigInt($v_1_c_199), $f_card_bg());
    $f_canvas__fill_rect(BigInt($v_1_c_199), 0, R.globalRead($g_BAR_Y,"BAR_Y",$w1183,$g_BAR_Y_ready), R.globalRead($g_W,"W",$w1184,$g_W_ready), (R.globalRead($g_H,"H",$w1185,$g_H_ready) - R.globalRead($g_BAR_Y,"BAR_Y",$w1186,$g_BAR_Y_ready)));
    $f_canvas__set_fill(BigInt($v_1_c_199), $f_hairline());
    $f_canvas__fill_rect(BigInt($v_1_c_199), 0, R.globalRead($g_BAR_Y,"BAR_Y",$w1187,$g_BAR_Y_ready), R.globalRead($g_W,"W",$w1188,$g_W_ready), 1);
    $f_canvas__set_fill(BigInt($v_1_c_199), $f_header_bg());
    $f_canvas__fill_round_rect(BigInt($v_1_c_199), $c_MARGIN, R.globalRead($g_FIELD_Y,"FIELD_Y",$w1189,$g_FIELD_Y_ready), 82, $c_FIELD_H, 12);
    $f_canvas__set_fill(BigInt($v_1_c_199), $f_on_header());
    $f_canvas__set_font(BigInt($v_1_c_199), ("700 16px " + $f_face()));
    $f_canvas__set_text_align(BigInt($v_1_c_199), "center");
    $f_canvas__fill_text(BigInt($v_1_c_199), "أضف", ($c_MARGIN + 41), (R.globalRead($g_FIELD_Y,"FIELD_Y",$w1190,$g_FIELD_Y_ready) + 33));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_draw_empty() {
  if (++R.calls.depth > 10000) R.stackTrap($w1195);
  R.calls.last = $w1195;
  try {
    let $v_1_c_200 = Number(R.globalRead($g_g_cv,"g_cv",$w1192,$g_g_cv_ready));
    $f_canvas__set_text_align(BigInt($v_1_c_200), "center");
    $f_canvas__set_fill(BigInt($v_1_c_200), $f_muted());
    $f_canvas__set_font(BigInt($v_1_c_200), ("600 17px " + $f_face()));
    $f_canvas__fill_text(BigInt($v_1_c_200), "مفيش حاجة على القايمة", (R.globalRead($g_W,"W",$w1193,$g_W_ready) / 2), ($c_LIST_TOP + 46));
    $f_canvas__set_font(BigInt($v_1_c_200), ("400 14px " + $f_face()));
    $f_canvas__fill_text(BigInt($v_1_c_200), "اكتب اللي محتاجه في الخانة تحت", (R.globalRead($g_W,"W",$w1194,$g_W_ready) / 2), ($c_LIST_TOP + 74));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_draw() {
  if (++R.calls.depth > 10000) R.stackTrap($w1199);
  R.calls.last = $w1199;
  try {
    let $v_1_c_201 = Number(R.globalRead($g_g_cv,"g_cv",$w1196,$g_g_cv_ready));
    $f_canvas__set_fill(BigInt($v_1_c_201), $f_page_bg());
    $f_canvas__fill_rect(BigInt($v_1_c_201), 0, 0, R.globalRead($g_W,"W",$w1197,$g_W_ready), R.globalRead($g_H,"H",$w1198,$g_H_ready));
    $f_draw_list();
    $f_draw_header();
    $f_draw_card();
    if (R.deepEq(R.vec_len(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; })), 0n)) {
        $f_draw_empty();
    }
    $f_draw_bar();
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_setup_page() {
  if (++R.calls.depth > 10000) R.stackTrap($w1203);
  R.calls.last = $w1203;
  try {
    let $v_1_body_202 = R.clone($f_web__body());
    $m_web__Node_set_style(R.ref(() => $v_1_body_202, ($x) => { $v_1_body_202 = $x; }), "margin", "0");
    $m_web__Node_set_style(R.ref(() => $v_1_body_202, ($x) => { $v_1_body_202 = $x; }), "padding", "0");
    $m_web__Node_set_style(R.ref(() => $v_1_body_202, ($x) => { $v_1_body_202 = $x; }), "overflow", "hidden");
    $m_web__Node_set_style(R.ref(() => $v_1_body_202, ($x) => { $v_1_body_202 = $x; }), "background", "#F4F1E8");
    let $v_1_c_203 = R.clone($f_canvas__node(R.globalRead($g_g_cv,"g_cv",$w1200,$g_g_cv_ready)));
    $m_web__Node_set_style(R.ref(() => $v_1_c_203, ($x) => { $v_1_c_203 = $x; }), "display", "block");
    $m_web__Node_set_style(R.ref(() => $v_1_c_203, ($x) => { $v_1_c_203 = $x; }), "touch-action", "none");
    $m_web__Node_set_style(R.ref(() => $v_1_c_203, ($x) => { $v_1_c_203 = $x; }), "width", (R.to_string(R.globalRead($g_W,"W",$w1201,$g_W_ready)) + "px"));
    $m_web__Node_set_style(R.ref(() => $v_1_c_203, ($x) => { $v_1_c_203 = $x; }), "height", (R.to_string(R.globalRead($g_H,"H",$w1202,$g_H_ready)) + "px"));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_make_field() {
  if (++R.calls.depth > 10000) R.stackTrap($w1205);
  R.calls.last = $w1205;
  try {
    let $v_1_i_204 = R.clone($f_web__create("input"));
    $m_web__Node_set_attr(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "type", "text");
    $m_web__Node_set_attr(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "id", "qaema-field");
    $m_web__Node_set_attr(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "placeholder", "مثال: طماطم ٢٥");
    $m_web__Node_set_attr(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "inputmode", "text");
    $m_web__Node_set_style(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "position", "absolute");
    $m_web__Node_set_style(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "left", "110px");
    $m_web__Node_set_style(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "top", "712px");
    $m_web__Node_set_style(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "width", "234px");
    $m_web__Node_set_style(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "height", "52px");
    $m_web__Node_set_style(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "box-sizing", "border-box");
    $m_web__Node_set_style(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "border", "1px solid #857F6C");
    $m_web__Node_set_style(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "border-radius", "10px");
    $m_web__Node_set_style(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "background", "#FBF9F2");
    $m_web__Node_set_style(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "color", "#1C1E1C");
    $m_web__Node_set_style(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "font", "15px system-ui, 'Noto Sans Arabic', sans-serif");
    $m_web__Node_set_style(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "padding", "0 14px");
    $m_web__Node_set_style(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "text-align", "right");
    $m_web__Node_set_style(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "direction", "rtl");
    $m_web__Node_set_style(R.ref(() => $v_1_i_204, ($x) => { $v_1_i_204 = $x; }), "outline", "none");
    $m_web__Node_append((() => { let $tmp1 = $f_web__body(); return R.ref(() => $tmp1, ($x) => { $tmp1 = $x; }); })(), R.clone($v_1_i_204));
    $g_g_input = R.readField($v_1_i_204, "h", $w1204);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_place_field() {
  if (++R.calls.depth > 10000) R.stackTrap($w1210);
  R.calls.last = $w1210;
  try {
    let $v_1_left_205 = (($c_MARGIN + 82) + 10);
    let $v_1_width_206 = ((R.globalRead($g_W,"W",$w1206,$g_W_ready) - $v_1_left_205) - $c_MARGIN);
    if (($v_1_width_206 < 120)) {
        $v_1_width_206 = 120;
    }
    let $v_1_c_207 = R.clone($f_canvas__node(R.globalRead($g_g_cv,"g_cv",$w1207,$g_g_cv_ready)));
    {
      const $match1 = R.deref($f_web__by_id("qaema-field"));
      if (($match1 !== null && true)) {
        const $v_1_i_208 = R.clone($match1);
          $m_web__Node_set_style(R.ref(() => $v_1_i_208, ($x) => { $v_1_i_208 = $x; }), "left", (R.to_string(($m_web__Node_x(R.ref(() => $v_1_c_207, ($x) => { $v_1_c_207 = $x; })) + $v_1_left_205)) + "px"));
          $m_web__Node_set_style(R.ref(() => $v_1_i_208, ($x) => { $v_1_i_208 = $x; }), "top", (R.to_string(($m_web__Node_y(R.ref(() => $v_1_c_207, ($x) => { $v_1_c_207 = $x; })) + R.globalRead($g_FIELD_Y,"FIELD_Y",$w1208,$g_FIELD_Y_ready))) + "px"));
          $m_web__Node_set_style(R.ref(() => $v_1_i_208, ($x) => { $v_1_i_208 = $x; }), "width", (R.to_string($v_1_width_206) + "px"));
      }
      else if (R.deepEq(null, $match1)) {
      }
      else { R.trap('internal', 'match fell through', $w1209); }
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_field_text() {
  if (++R.calls.depth > 10000) R.stackTrap($w1213);
  R.calls.last = $w1213;
  try {
    if (R.deepEq(R.globalRead($g_g_input,"g_input",$w1211,$g_g_input_ready), 0n)) {
        return "";
    }
    let $v_1_v_209 = R.struct("web::Node", { h: R.globalRead($g_g_input,"g_input",$w1212,$g_g_input_ready) });
    return $m_web__Node_value(R.ref(() => $v_1_v_209, ($x) => { $v_1_v_209 = $x; }));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_field_clear() {
  if (++R.calls.depth > 10000) R.stackTrap($w1216);
  R.calls.last = $w1216;
  try {
    if (R.deepEq(R.globalRead($g_g_input,"g_input",$w1214,$g_g_input_ready), 0n)) {
        return;
    }
    let $v_1_v_210 = R.struct("web::Node", { h: R.globalRead($g_g_input,"g_input",$w1215,$g_g_input_ready) });
    $m_web__Node_set_value(R.ref(() => $v_1_v_210, ($x) => { $v_1_v_210 = $x; }), "");
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_items_to_text() {
  if (++R.calls.depth > 10000) R.stackTrap($w1223);
  R.calls.last = $w1223;
  try {
    let $v_1_s_211 = "";
    let $v_1_i_212 = 0n;
    while (($v_1_i_212 < R.vec_len(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; })))) {
      let $v_1_it_213 = R.clone(R.indexGet(R.globalRead($g_g_items,"g_items",$w1217,$g_g_items_ready), $v_1_i_212, $w1218));
      $v_1_s_211 = (((($v_1_s_211 + R.readField($v_1_it_213, "name", $w1219)) + "|") + R.to_string(R.readField($v_1_it_213, "cents", $w1220))) + "|");
      if (R.readField($v_1_it_213, "bought", $w1221)) {
          $v_1_s_211 = ($v_1_s_211 + "1\n");
      } else {
          $v_1_s_211 = ($v_1_s_211 + "0\n");
      }
      $v_1_i_212 = R.addB($v_1_i_212, 1n, 0n, 18446744073709551615n, "uint64", $w1222);
    }
    return $v_1_s_211;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_save_items() {
  if (++R.calls.depth > 10000) R.stackTrap($w1224);
  R.calls.last = $w1224;
  try {
    let $v_1_st_214 = R.clone($f_web__local_storage());
    let $v_1__ok_215 = $m_web__Storage_set(R.ref(() => $v_1_st_214, ($x) => { $v_1_st_214 = $x; }), "qaema/items", $f_items_to_text());
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_parse_items($v__f_parse_items_raw) {
  if (++R.calls.depth > 10000) R.stackTrap($w1233);
  R.calls.last = $w1233;
  try {
    let $v_1_n_216 = 0n;
    let $v_1_total_217 = R.len($v__f_parse_items_raw);
    let $v_1_i_218 = 0n;
    let $v_1_name_219 = "";
    let $v_1_cents_220 = 0n;
    let $v_1_field_221 = 0n;
    let $v_1_bad_222 = false;
    let $v_1_bought_223 = false;
    while (($v_1_i_218 <= $v_1_total_217)) {
      let $v_1_ch_224 = "";
      if (($v_1_i_218 < $v_1_total_217)) {
          $v_1_ch_224 = (() => {     {
      const $match1 = R.deref(R.strCall("string::slice", [$v__f_parse_items_raw, $v_1_i_218, R.addB($v_1_i_218, 1n, 0n, 18446744073709551615n, "uint64", $w1225)], $w1226));
      if (($match1.tag === "Ok" && true)) {
        const $v_2_v_225 = R.clone($match1.vals[0]);
          return $v_2_v_225;
      }
      else if (($match1.tag === "Err" && true)) {
        const $v_2_e_226 = R.clone($match1.vals[0]);
          return "";
      }
      else { R.trap('internal', 'match fell through', $w1227); }
    } })();
      }
      if ((R.deepEq($v_1_i_218, $v_1_total_217) || R.deepEq($v_1_ch_224, "\n"))) {
          if (((R.deepEq($v_1_field_221, 2n) && !($v_1_bad_222)) && (R.len($v_1_name_219) > 0n))) {
              R.vec_push(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; }), R.struct("Item", { name: $v_1_name_219, cents: $v_1_cents_220, bought: $v_1_bought_223 }));
              $v_1_n_216 = R.addB($v_1_n_216, 1n, -9223372036854775808n, 9223372036854775807n, "int64", $w1228);
          }
          $v_1_name_219 = "";
          $v_1_cents_220 = 0n;
          $v_1_field_221 = 0n;
          $v_1_bad_222 = false;
          $v_1_bought_223 = false;
      } else {
        if (R.deepEq($v_1_ch_224, "|")) {
            $v_1_field_221 = R.addB($v_1_field_221, 1n, -9223372036854775808n, 9223372036854775807n, "int64", $w1229);
        } else {
          if (R.deepEq($v_1_field_221, 0n)) {
              $v_1_name_219 = ($v_1_name_219 + $v_1_ch_224);
          } else {
            if (R.deepEq($v_1_field_221, 1n)) {
                let $v_2_d_227 = $f_digit_value($v_1_ch_224);
                if (($v_2_d_227 < 0n)) {
                    $v_1_bad_222 = true;
                } else {
                    $v_1_cents_220 = R.addB(R.mulB($v_1_cents_220, 10n, -9223372036854775808n, 9223372036854775807n, "int64", $w1230), $v_2_d_227, -9223372036854775808n, 9223372036854775807n, "int64", $w1231);
                }
            } else {
                $v_1_bought_223 = R.deepEq($v_1_ch_224, "1");
            }
          }
        }
      }
      $v_1_i_218 = R.addB($v_1_i_218, 1n, 0n, 18446744073709551615n, "uint64", $w1232);
    }
    return $v_1_n_216;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_load_items() {
  if (++R.calls.depth > 10000) R.stackTrap($w1235);
  R.calls.last = $w1235;
  try {
    let $v_1_st_228 = R.clone($f_web__local_storage());
    {
      const $match1 = R.deref($m_web__Storage_get(R.ref(() => $v_1_st_228, ($x) => { $v_1_st_228 = $x; }), "qaema/items"));
      if (($match1 !== null && true)) {
        const $v_1_raw_229 = R.clone($match1);
          let $v_2_n_230 = $f_parse_items($v_1_raw_229);
          if (($v_2_n_230 > 0n)) {
              $f_sort_items();
          }
          return true;
      }
      else if (R.deepEq(null, $match1)) {
          return false;
      }
      else { R.trap('internal', 'match fell through', $w1234); }
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_digit_value($v__f_digit_value_ch) {
  if (++R.calls.depth > 10000) R.stackTrap($w1236);
  R.calls.last = $w1236;
  try {
    if ((R.deepEq($v__f_digit_value_ch, "٠") || R.deepEq($v__f_digit_value_ch, "0"))) {
        return 0n;
    }
    if ((R.deepEq($v__f_digit_value_ch, "١") || R.deepEq($v__f_digit_value_ch, "1"))) {
        return 1n;
    }
    if ((R.deepEq($v__f_digit_value_ch, "٢") || R.deepEq($v__f_digit_value_ch, "2"))) {
        return 2n;
    }
    if ((R.deepEq($v__f_digit_value_ch, "٣") || R.deepEq($v__f_digit_value_ch, "3"))) {
        return 3n;
    }
    if ((R.deepEq($v__f_digit_value_ch, "٤") || R.deepEq($v__f_digit_value_ch, "4"))) {
        return 4n;
    }
    if ((R.deepEq($v__f_digit_value_ch, "٥") || R.deepEq($v__f_digit_value_ch, "5"))) {
        return 5n;
    }
    if ((R.deepEq($v__f_digit_value_ch, "٦") || R.deepEq($v__f_digit_value_ch, "6"))) {
        return 6n;
    }
    if ((R.deepEq($v__f_digit_value_ch, "٧") || R.deepEq($v__f_digit_value_ch, "7"))) {
        return 7n;
    }
    if ((R.deepEq($v__f_digit_value_ch, "٨") || R.deepEq($v__f_digit_value_ch, "8"))) {
        return 8n;
    }
    if ((R.deepEq($v__f_digit_value_ch, "٩") || R.deepEq($v__f_digit_value_ch, "9"))) {
        return 9n;
    }
    return -1n;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_is_digitish($v__f_is_digitish_ch) {
  if (++R.calls.depth > 10000) R.stackTrap($w1237);
  R.calls.last = $w1237;
  try {
    return (($f_digit_value($v__f_is_digitish_ch) >= 0n) || R.deepEq($v__f_is_digitish_ch, "."));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_parse_cents($v__f_parse_cents_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w1250);
  R.calls.last = $w1250;
  try {
    let $v_1_whole_231 = 0n;
    let $v_1_frac_232 = 0n;
    let $v_1_seen_dot_233 = false;
    let $v_1_frac_n_234 = 0n;
    let $v_1_ok_235 = true;
    let $v_1_i_236 = 0n;
    while (($v_1_i_236 < R.len($v__f_parse_cents_s))) {
      let $v_1_ch_239 = (() => {   {
    const $match1 = R.deref(R.strCall("string::slice", [$v__f_parse_cents_s, $v_1_i_236, R.addB($v_1_i_236, 1n, 0n, 18446744073709551615n, "uint64", $w1238)], $w1239));
    if (($match1.tag === "Ok" && true)) {
      const $v_1_v_237 = R.clone($match1.vals[0]);
        return $v_1_v_237;
    }
    else if (($match1.tag === "Err" && true)) {
      const $v_1_e_238 = R.clone($match1.vals[0]);
        return "";
    }
    else { R.trap('internal', 'match fell through', $w1240); }
  } })();
      if (R.deepEq($v_1_ch_239, ".")) {
          if ($v_1_seen_dot_233) {
              $v_1_ok_235 = false;
          }
          $v_1_seen_dot_233 = true;
      } else {
          let $v_2_d_240 = $f_digit_value($v_1_ch_239);
          if (($v_2_d_240 < 0n)) {
              $v_1_ok_235 = false;
          } else {
            if ($v_1_seen_dot_233) {
                if (($v_1_frac_n_234 < 2n)) {
                    $v_1_frac_232 = R.addB(R.mulB($v_1_frac_232, 10n, -9223372036854775808n, 9223372036854775807n, "int64", $w1241), $v_2_d_240, -9223372036854775808n, 9223372036854775807n, "int64", $w1242);
                    $v_1_frac_n_234 = R.addB($v_1_frac_n_234, 1n, -9223372036854775808n, 9223372036854775807n, "int64", $w1243);
                }
            } else {
                $v_1_whole_231 = R.addB(R.mulB($v_1_whole_231, 10n, -9223372036854775808n, 9223372036854775807n, "int64", $w1244), $v_2_d_240, -9223372036854775808n, 9223372036854775807n, "int64", $w1245);
            }
          }
      }
      $v_1_i_236 = R.addB($v_1_i_236, 1n, 0n, 18446744073709551615n, "uint64", $w1246);
    }
    if (!($v_1_ok_235)) {
        return -1n;
    }
    if (R.deepEq($v_1_frac_n_234, 1n)) {
        $v_1_frac_232 = R.mulB($v_1_frac_232, 10n, -9223372036854775808n, 9223372036854775807n, "int64", $w1247);
    }
    return R.addB(R.mulB($v_1_whole_231, 100n, -9223372036854775808n, 9223372036854775807n, "int64", $w1248), $v_1_frac_232, -9223372036854775808n, 9223372036854775807n, "int64", $w1249);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_add_from_field() {
  if (++R.calls.depth > 10000) R.stackTrap($w1255);
  R.calls.last = $w1255;
  try {
    let $v_1_raw_241 = $f_field_text();
    if ($f_text__is_blank($v_1_raw_241)) {
        return;
    }
    let $v_1_ws_242 = $f_text__words($v_1_raw_241);
    if ((R.vec_len(R.ref(() => $v_1_ws_242, ($x) => { $v_1_ws_242 = $x; })) < 2n)) {
        return;
    }
    let $v_1_last_243 = R.subB(R.vec_len(R.ref(() => $v_1_ws_242, ($x) => { $v_1_ws_242 = $x; })), 1n, 0n, 18446744073709551615n, "uint64", $w1251);
    let $v_1_price_244 = R.indexGet($v_1_ws_242, $v_1_last_243, $w1252);
    let $v_1_name_245 = "";
    let $v_1_i_246 = 0n;
    while (($v_1_i_246 < $v_1_last_243)) {
      if (($v_1_i_246 > 0n)) {
          $v_1_name_245 = ($v_1_name_245 + " ");
      }
      $v_1_name_245 = ($v_1_name_245 + R.indexGet($v_1_ws_242, $v_1_i_246, $w1253));
      $v_1_i_246 = R.addB($v_1_i_246, 1n, 0n, 18446744073709551615n, "uint64", $w1254);
    }
    let $v_1_cents_247 = $f_parse_cents($v_1_price_244);
    if (($v_1_cents_247 < 0n)) {
        return;
    }
    R.vec_push(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; }), R.struct("Item", { name: $v_1_name_245, cents: $v_1_cents_247, bought: false }));
    $f_sort_items();
    $f_field_clear();
    $f_save_items();
    $g_g_scroll = $f_max_scroll();
    $f_draw();
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_toggle($v__f_toggle_i) {
  if (++R.calls.depth > 10000) R.stackTrap($w1265);
  R.calls.last = $w1265;
  try {
    let $v_1_it_248 = R.clone(R.indexGet(R.globalRead($g_g_items,"g_items",$w1256,$g_g_items_ready), R.fit($v__f_toggle_i, "uint64", $w1257), $w1258));
    let $v_1_was_249 = R.readField($v_1_it_248, "bought", $w1259);
    R.indexSet(R.globalRead($g_g_items,"g_items",$w1262,$g_g_items_ready), R.fit($v__f_toggle_i, "uint64", $w1263), R.struct("Item", { name: R.readField($v_1_it_248, "name", $w1260), cents: R.readField($v_1_it_248, "cents", $w1261), bought: !($v_1_was_249) }), $w1264);
    $f_sort_items();
    $f_save_items();
    $f_draw();
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_sort_items() {
  if (++R.calls.depth > 10000) R.stackTrap($w1278);
  R.calls.last = $w1278;
  try {
    let $v_1_out_250 = R.vec_new();
    let $v_1_k_251 = 0n;
    while (($v_1_k_251 < R.vec_len(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; })))) {
      if (!(R.readField(R.indexGet(R.globalRead($g_g_items,"g_items",$w1266,$g_g_items_ready), $v_1_k_251, $w1267), "bought", $w1268))) {
          R.vec_push(R.ref(() => $v_1_out_250, ($x) => { $v_1_out_250 = $x; }), R.indexGet(R.globalRead($g_g_items,"g_items",$w1269,$g_g_items_ready), $v_1_k_251, $w1270));
      }
      $v_1_k_251 = R.addB($v_1_k_251, 1n, 0n, 18446744073709551615n, "uint64", $w1271);
    }
    $v_1_k_251 = 0n;
    while (($v_1_k_251 < R.vec_len(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; })))) {
      if (R.readField(R.indexGet(R.globalRead($g_g_items,"g_items",$w1272,$g_g_items_ready), $v_1_k_251, $w1273), "bought", $w1274)) {
          R.vec_push(R.ref(() => $v_1_out_250, ($x) => { $v_1_out_250 = $x; }), R.indexGet(R.globalRead($g_g_items,"g_items",$w1275,$g_g_items_ready), $v_1_k_251, $w1276));
      }
      $v_1_k_251 = R.addB($v_1_k_251, 1n, 0n, 18446744073709551615n, "uint64", $w1277);
    }
    $g_g_items = $v_1_out_250;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_remove_at($v__f_remove_at_i) {
  if (++R.calls.depth > 10000) R.stackTrap($w1284);
  R.calls.last = $w1284;
  try {
    let $v_1_out_252 = R.vec_new();
    let $v_1_k_253 = 0n;
    while (($v_1_k_253 < R.vec_len(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; })))) {
      if (!R.deepEq(R.fit($v_1_k_253, "int64", $w1279), $v__f_remove_at_i)) {
          R.vec_push(R.ref(() => $v_1_out_252, ($x) => { $v_1_out_252 = $x; }), R.indexGet(R.globalRead($g_g_items,"g_items",$w1280,$g_g_items_ready), $v_1_k_253, $w1281));
      }
      $v_1_k_253 = R.addB($v_1_k_253, 1n, 0n, 18446744073709551615n, "uint64", $w1282);
    }
    $g_g_items = $v_1_out_252;
    $f_save_items();
    if ((R.globalRead($g_g_scroll,"g_scroll",$w1283,$g_g_scroll_ready) > $f_max_scroll())) {
        $g_g_scroll = $f_max_scroll();
    }
    $f_draw();
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_row_at($v__f_row_at_y) {
  if (++R.calls.depth > 10000) R.stackTrap($w1287);
  R.calls.last = $w1287;
  try {
    if ((($v__f_row_at_y < $c_LIST_TOP) || ($v__f_row_at_y > $f_list_bottom()))) {
        return -1n;
    }
    let $v_1_i_254 = 0n;
    while (($v_1_i_254 < R.fit(R.vec_len(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; })), "int64", $w1285))) {
      let $v_1_top_255 = $f_row_top($v_1_i_254);
      if ((($v__f_row_at_y >= $v_1_top_255) && ($v__f_row_at_y < ($v_1_top_255 + $c_ROW_H)))) {
          return $v_1_i_254;
      }
      $v_1_i_254 = R.addB($v_1_i_254, 1n, -9223372036854775808n, 9223372036854775807n, "int64", $w1286);
    }
    return -1n;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_on_down() {
  if (++R.calls.depth > 10000) R.stackTrap($w1296);
  R.calls.last = $w1296;
  try {
    let $v_1_x_256 = $f_canvas__ev_num(R.globalRead($g_g_cv,"g_cv",$w1288,$g_g_cv_ready), "x");
    let $v_1_y_257 = $f_canvas__ev_num(R.globalRead($g_g_cv,"g_cv",$w1289,$g_g_cv_ready), "y");
    $g_g_down = true;
    $g_g_moved = false;
    $g_g_down_y = $v_1_y_257;
    $g_g_down_x = $v_1_x_256;
    $g_g_down_scroll = R.globalRead($g_g_scroll,"g_scroll",$w1290,$g_g_scroll_ready);
    if ((R.globalRead($g_g_open,"g_open",$w1291,$g_g_open_ready) >= 0n)) {
        let $v_2_open_top_258 = $f_row_top(R.globalRead($g_g_open,"g_open",$w1292,$g_g_open_ready));
        if ((((($v_1_x_256 >= $c_MARGIN) && ($v_1_x_256 <= ($c_MARGIN + $c_REVEAL_W))) && ($v_1_y_257 >= $v_2_open_top_258)) && ($v_1_y_257 <= ($v_2_open_top_258 + $c_ROW_H)))) {
            let $v_3_target_259 = R.globalRead($g_g_open,"g_open",$w1293,$g_g_open_ready);
            $g_g_open = -1n;
            $g_g_dx = 0;
            $f_remove_at($v_3_target_259);
            $g_g_down = false;
            return;
        }
        $g_g_open = -1n;
        $g_g_dx = 0;
        $f_draw();
        $g_g_down = false;
        return;
    }
    if ((((($v_1_y_257 >= R.globalRead($g_FIELD_Y,"FIELD_Y",$w1294,$g_FIELD_Y_ready)) && ($v_1_y_257 <= (R.globalRead($g_FIELD_Y,"FIELD_Y",$w1295,$g_FIELD_Y_ready) + $c_FIELD_H))) && ($v_1_x_256 >= $c_MARGIN)) && ($v_1_x_256 <= ($c_MARGIN + 82)))) {
        $f_add_from_field();
        $g_g_down = false;
        return;
    }
    let $v_1_i_260 = $f_row_at($v_1_y_257);
    if (($v_1_i_260 < 0n)) {
        return;
    }
    let $v_1_cy_261 = ($f_row_top($v_1_i_260) + ($c_ROW_H / 2));
    let $v_1_dx_ring_262 = ($v_1_x_256 - $f_ring_cx());
    let $v_1_dy_ring_263 = ($v_1_y_257 - $v_1_cy_261);
    if (((($v_1_dx_ring_262 * $v_1_dx_ring_262) + ($v_1_dy_ring_263 * $v_1_dy_ring_263)) <= 576)) {
        $f_toggle($v_1_i_260);
        $g_g_down = false;
        return;
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_on_move() {
  if (++R.calls.depth > 10000) R.stackTrap($w1309);
  R.calls.last = $w1309;
  try {
    if (!(R.globalRead($g_g_down,"g_down",$w1297,$g_g_down_ready))) {
        return;
    }
    let $v_1_x_264 = $f_canvas__ev_num(R.globalRead($g_g_cv,"g_cv",$w1298,$g_g_cv_ready), "x");
    let $v_1_y_265 = $f_canvas__ev_num(R.globalRead($g_g_cv,"g_cv",$w1299,$g_g_cv_ready), "y");
    let $v_1_dx_266 = ($v_1_x_264 - R.globalRead($g_g_down_x,"g_down_x",$w1300,$g_g_down_x_ready));
    let $v_1_dy_267 = ($v_1_y_265 - R.globalRead($g_g_down_y,"g_down_y",$w1301,$g_g_down_y_ready));
    let $v_1_ady_268 = $v_1_dy_267;
    if (($v_1_ady_268 < 0)) {
        $v_1_ady_268 = (0 - $v_1_ady_268);
    }
    let $v_1_adx_269 = $v_1_dx_266;
    if (($v_1_adx_269 < 0)) {
        $v_1_adx_269 = (0 - $v_1_adx_269);
    }
    if (((R.globalRead($g_g_drag_row,"g_drag_row",$w1302,$g_g_drag_row_ready) < 0n) && !(R.globalRead($g_g_moved,"g_moved",$w1303,$g_g_moved_ready)))) {
        if ((($v_1_adx_269 > 6) || ($v_1_ady_268 > 6))) {
            $g_g_moved = true;
            if ((($v_1_adx_269 > 6) && ($v_1_adx_269 > $v_1_ady_268))) {
                let $v_4_i_270 = $f_row_at(R.globalRead($g_g_down_y,"g_down_y",$w1304,$g_g_down_y_ready));
                if (($v_4_i_270 >= 0n)) {
                    $g_g_drag_row = $v_4_i_270;
                }
            }
        }
    }
    if ((R.globalRead($g_g_drag_row,"g_drag_row",$w1305,$g_g_drag_row_ready) >= 0n)) {
        let $v_2_v_271 = $v_1_dx_266;
        if (($v_2_v_271 < 0)) {
            $v_2_v_271 = 0;
        }
        if (($v_2_v_271 > $c_REVEAL_W)) {
            $v_2_v_271 = $c_REVEAL_W;
        }
        $g_g_dx = $v_2_v_271;
        $f_draw();
        return;
    }
    if (!(R.globalRead($g_g_moved,"g_moved",$w1306,$g_g_moved_ready))) {
        return;
    }
    let $v_1_s_272 = (R.globalRead($g_g_down_scroll,"g_down_scroll",$w1307,$g_g_down_scroll_ready) - $v_1_dy_267);
    if (($v_1_s_272 < 0)) {
        $v_1_s_272 = 0;
    }
    if (($v_1_s_272 > $f_max_scroll())) {
        $v_1_s_272 = $f_max_scroll();
    }
    if (!R.deepEq($v_1_s_272, R.globalRead($g_g_scroll,"g_scroll",$w1308,$g_g_scroll_ready))) {
        $g_g_scroll = $v_1_s_272;
        $f_draw();
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_on_up() {
  if (++R.calls.depth > 10000) R.stackTrap($w1313);
  R.calls.last = $w1313;
  try {
    if ((R.globalRead($g_g_drag_row,"g_drag_row",$w1310,$g_g_drag_row_ready) >= 0n)) {
        if ((R.globalRead($g_g_dx,"g_dx",$w1311,$g_g_dx_ready) >= $c_REVEAL_AT)) {
            $g_g_open = R.globalRead($g_g_drag_row,"g_drag_row",$w1312,$g_g_drag_row_ready);
            $g_g_dx = $c_REVEAL_W;
        } else {
            $g_g_open = -1n;
            $g_g_dx = 0;
        }
        $g_g_drag_row = -1n;
        $f_draw();
    }
    $g_g_down = false;
    $g_g_moved = false;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_on_wheel() {
  if (++R.calls.depth > 10000) R.stackTrap($w1317);
  R.calls.last = $w1317;
  try {
    let $v_1_dy_273 = $f_canvas__ev_num(R.globalRead($g_g_cv,"g_cv",$w1314,$g_g_cv_ready), "dy");
    let $v_1_s_274 = (R.globalRead($g_g_scroll,"g_scroll",$w1315,$g_g_scroll_ready) + $v_1_dy_273);
    if (($v_1_s_274 < 0)) {
        $v_1_s_274 = 0;
    }
    if (($v_1_s_274 > $f_max_scroll())) {
        $v_1_s_274 = $f_max_scroll();
    }
    if (!R.deepEq($v_1_s_274, R.globalRead($g_g_scroll,"g_scroll",$w1316,$g_g_scroll_ready))) {
        $g_g_scroll = $v_1_s_274;
        $f_draw();
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_on_resize($v__f_on_resize_e) {
  if (++R.calls.depth > 10000) R.stackTrap($w1324);
  R.calls.last = $w1324;
  try {
    $f_layout();
    $f_canvas__resize(R.globalRead($g_g_cv,"g_cv",$w1318,$g_g_cv_ready), R.castFloatToInt(R.globalRead($g_W,"W",$w1319,$g_W_ready), "int32", $w1320), R.castFloatToInt(R.globalRead($g_H,"H",$w1321,$g_H_ready), "int32", $w1322));
    $f_setup_page();
    $f_place_field();
    if ((R.globalRead($g_g_scroll,"g_scroll",$w1323,$g_g_scroll_ready) > $f_max_scroll())) {
        $g_g_scroll = $f_max_scroll();
    }
    $f_draw();
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_main() {
  if (++R.calls.depth > 10000) R.stackTrap($w1340);
  R.calls.last = $w1340;
  try {
    $f_layout();
    $g_g_cv = $f_canvas__create(R.castFloatToInt(R.globalRead($g_W,"W",$w1325,$g_W_ready), "int32", $w1326), R.castFloatToInt(R.globalRead($g_H,"H",$w1327,$g_H_ready), "int32", $w1328));
    $f_canvas__mount(R.globalRead($g_g_cv,"g_cv",$w1329,$g_g_cv_ready));
    $f_setup_page();
    $f_canvas__on(R.globalRead($g_g_cv,"g_cv",$w1330,$g_g_cv_ready), "pointerdown", $f_on_down);
    $f_canvas__on(R.globalRead($g_g_cv,"g_cv",$w1331,$g_g_cv_ready), "pointermove", $f_on_move);
    $f_canvas__on(R.globalRead($g_g_cv,"g_cv",$w1332,$g_g_cv_ready), "pointerup", $f_on_up);
    $f_canvas__on(R.globalRead($g_g_cv,"g_cv",$w1333,$g_g_cv_ready), "pointercancel", $f_on_up);
    $f_canvas__on(R.globalRead($g_g_cv,"g_cv",$w1334,$g_g_cv_ready), "wheel", $f_on_wheel);
    $f_make_field();
    if (!($f_load_items())) {
        $f_seed();
        $f_save_items();
    }
    $f_place_field();
    let $v_1__resize_275 = R.clone($f_web__on(R.clone($f_web__window()), "resize", $f_on_resize));
    $f_draw();
    R.print(((((("qaema ready: " + R.to_string(R.castFloatToInt(R.globalRead($g_W,"W",$w1335,$g_W_ready), "int64", $w1336))) + "x") + R.to_string(R.castFloatToInt(R.globalRead($g_H,"H",$w1337,$g_H_ready), "int64", $w1338))) + " items=") + R.to_string(R.fit(R.vec_len(R.ref(() => $g_g_items, ($x) => { $g_g_items = $x; })), "int64", $w1339))));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__fail_web__Response_($v__f_web__fail_web__Response__code, $v__f_web__fail_web__Response__message) {
  if (++R.calls.depth > 10000) R.stackTrap($w1342);
  R.calls.last = $w1342;
  try {
    return R.variant("Result<web::Response>", "Err", [R.struct("StdError", { code: $v__f_web__fail_web__Response__code, message: $v__f_web__fail_web__Response__message })], $w1341);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__fail_web__Db_($v__f_web__fail_web__Db__code, $v__f_web__fail_web__Db__message) {
  if (++R.calls.depth > 10000) R.stackTrap($w1342);
  R.calls.last = $w1342;
  try {
    return R.variant("Result<web::Db>", "Err", [R.struct("StdError", { code: $v__f_web__fail_web__Db__code, message: $v__f_web__fail_web__Db__message })], $w1341);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__fail_string_($v__f_web__fail_string__code, $v__f_web__fail_string__message) {
  if (++R.calls.depth > 10000) R.stackTrap($w1342);
  R.calls.last = $w1342;
  try {
    return R.variant("Result<string>", "Err", [R.struct("StdError", { code: $v__f_web__fail_string__code, message: $v__f_web__fail_string__message })], $w1341);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $f_web__fail_bool_($v__f_web__fail_bool__code, $v__f_web__fail_bool__message) {
  if (++R.calls.depth > 10000) R.stackTrap($w1342);
  R.calls.last = $w1342;
  try {
    return R.variant("Result<bool>", "Err", [R.struct("StdError", { code: $v__f_web__fail_bool__code, message: $v__f_web__fail_bool__message })], $w1341);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_pixelsink__NullSink_plot($v__m_pixelsink__NullSink_plot_self, $v__m_pixelsink__NullSink_plot_x, $v__m_pixelsink__NullSink_plot_y, $v__m_pixelsink__NullSink_plot_color, $v__m_pixelsink__NullSink_plot_cover) {
  if (++R.calls.depth > 10000) R.stackTrap($w1343);
  R.calls.last = $w1343;
  try {
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_pixelsink__NullSink_hline($v__m_pixelsink__NullSink_hline_self, $v__m_pixelsink__NullSink_hline_x, $v__m_pixelsink__NullSink_hline_y, $v__m_pixelsink__NullSink_hline_len, $v__m_pixelsink__NullSink_hline_color) {
  if (++R.calls.depth > 10000) R.stackTrap($w1344);
  R.calls.last = $w1344;
  try {
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_pixelsink__NullSink_vline($v__m_pixelsink__NullSink_vline_self, $v__m_pixelsink__NullSink_vline_x, $v__m_pixelsink__NullSink_vline_y, $v__m_pixelsink__NullSink_vline_len, $v__m_pixelsink__NullSink_vline_color) {
  if (++R.calls.depth > 10000) R.stackTrap($w1345);
  R.calls.last = $w1345;
  try {
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_pixelsink__NullSink_fill_rect($v__m_pixelsink__NullSink_fill_rect_self, $v__m_pixelsink__NullSink_fill_rect_x, $v__m_pixelsink__NullSink_fill_rect_y, $v__m_pixelsink__NullSink_fill_rect_w, $v__m_pixelsink__NullSink_fill_rect_h, $v__m_pixelsink__NullSink_fill_rect_color) {
  if (++R.calls.depth > 10000) R.stackTrap($w1346);
  R.calls.last = $w1346;
  try {
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_pixelsink__NullSink_span_opaque($v__m_pixelsink__NullSink_span_opaque_self, $v__m_pixelsink__NullSink_span_opaque_x0, $v__m_pixelsink__NullSink_span_opaque_y, $v__m_pixelsink__NullSink_span_opaque_x1, $v__m_pixelsink__NullSink_span_opaque_color) {
  if (++R.calls.depth > 10000) R.stackTrap($w1347);
  R.calls.last = $w1347;
  try {
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_pixelsink__NullSink_blend_span($v__m_pixelsink__NullSink_blend_span_self, $v__m_pixelsink__NullSink_blend_span_x, $v__m_pixelsink__NullSink_blend_span_y, $v__m_pixelsink__NullSink_blend_span_len, $v__m_pixelsink__NullSink_blend_span_color) {
  if (++R.calls.depth > 10000) R.stackTrap($w1348);
  R.calls.last = $w1348;
  try {
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_pixelsink__NullSink_width($v__m_pixelsink__NullSink_width_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1350);
  R.calls.last = $w1350;
  try {
    return R.readField(R.deref($v__m_pixelsink__NullSink_width_self), "w", $w1349);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_pixelsink__NullSink_height($v__m_pixelsink__NullSink_height_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1352);
  R.calls.last = $w1352;
  try {
    return R.readField(R.deref($v__m_pixelsink__NullSink_height_self), "h", $w1351);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_pixelsink__NullSink_clip_x0($v__m_pixelsink__NullSink_clip_x0_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1353);
  R.calls.last = $w1353;
  try {
    return 0n;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_pixelsink__NullSink_clip_y0($v__m_pixelsink__NullSink_clip_y0_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1354);
  R.calls.last = $w1354;
  try {
    return 0n;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_pixelsink__NullSink_clip_x1($v__m_pixelsink__NullSink_clip_x1_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1356);
  R.calls.last = $w1356;
  try {
    return R.readField(R.deref($v__m_pixelsink__NullSink_clip_x1_self), "w", $w1355);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_pixelsink__NullSink_clip_y1($v__m_pixelsink__NullSink_clip_y1_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1358);
  R.calls.last = $w1358;
  try {
    return R.readField(R.deref($v__m_pixelsink__NullSink_clip_y1_self), "h", $w1357);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_pixelsink__NullSink_flush($v__m_pixelsink__NullSink_flush_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1359);
  R.calls.last = $w1359;
  try {
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_query($v__m_web__Node_query_self, $v__m_web__Node_query_sel) {
  if (++R.calls.depth > 10000) R.stackTrap($w1362);
  R.calls.last = $w1362;
  try {
    return $f_web__opt_node($f_web__web_query(R.readField(R.deref($v__m_web__Node_query_self), "h", $w1360), $v__m_web__Node_query_sel, $w1361));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_query_all($v__m_web__Node_query_all_self, $v__m_web__Node_query_all_sel) {
  if (++R.calls.depth > 10000) R.stackTrap($w1365);
  R.calls.last = $w1365;
  try {
    return $f_web__nodes_of($f_web__web_query_all(R.readField(R.deref($v__m_web__Node_query_all_self), "h", $w1363), $v__m_web__Node_query_all_sel, $w1364));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_closest($v__m_web__Node_closest_self, $v__m_web__Node_closest_sel) {
  if (++R.calls.depth > 10000) R.stackTrap($w1368);
  R.calls.last = $w1368;
  try {
    return $f_web__opt_node($f_web__web_closest(R.readField(R.deref($v__m_web__Node_closest_self), "h", $w1366), $v__m_web__Node_closest_sel, $w1367));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_matches($v__m_web__Node_matches_self, $v__m_web__Node_matches_sel) {
  if (++R.calls.depth > 10000) R.stackTrap($w1371);
  R.calls.last = $w1371;
  try {
    return $f_web__web_matches(R.readField(R.deref($v__m_web__Node_matches_self), "h", $w1369), $v__m_web__Node_matches_sel, $w1370);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_tag($v__m_web__Node_tag_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1374);
  R.calls.last = $w1374;
  try {
    return $f_web__web_tag(R.readField(R.deref($v__m_web__Node_tag_self), "h", $w1372), $w1373);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_append($v__m_web__Node_append_self, $v__m_web__Node_append_child) {
  if (++R.calls.depth > 10000) R.stackTrap($w1378);
  R.calls.last = $w1378;
  try {
    $f_web__web_append(R.readField(R.deref($v__m_web__Node_append_self), "h", $w1375), R.readField($v__m_web__Node_append_child, "h", $w1376), $w1377);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_prepend($v__m_web__Node_prepend_self, $v__m_web__Node_prepend_child) {
  if (++R.calls.depth > 10000) R.stackTrap($w1382);
  R.calls.last = $w1382;
  try {
    $f_web__web_prepend(R.readField(R.deref($v__m_web__Node_prepend_self), "h", $w1379), R.readField($v__m_web__Node_prepend_child, "h", $w1380), $w1381);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_insert_before($v__m_web__Node_insert_before_self, $v__m_web__Node_insert_before_child, $v__m_web__Node_insert_before_reference) {
  if (++R.calls.depth > 10000) R.stackTrap($w1387);
  R.calls.last = $w1387;
  try {
    $f_web__web_insert_before(R.readField(R.deref($v__m_web__Node_insert_before_self), "h", $w1383), R.readField($v__m_web__Node_insert_before_child, "h", $w1384), R.readField($v__m_web__Node_insert_before_reference, "h", $w1385), $w1386);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_replace_with($v__m_web__Node_replace_with_self, $v__m_web__Node_replace_with_other) {
  if (++R.calls.depth > 10000) R.stackTrap($w1391);
  R.calls.last = $w1391;
  try {
    $f_web__web_replace(R.readField(R.deref($v__m_web__Node_replace_with_self), "h", $w1388), R.readField($v__m_web__Node_replace_with_other, "h", $w1389), $w1390);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_remove($v__m_web__Node_remove_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1394);
  R.calls.last = $w1394;
  try {
    $f_web__web_remove(R.readField(R.deref($v__m_web__Node_remove_self), "h", $w1392), $w1393);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_clear($v__m_web__Node_clear_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1397);
  R.calls.last = $w1397;
  try {
    $f_web__web_clear(R.readField(R.deref($v__m_web__Node_clear_self), "h", $w1395), $w1396);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_clone_node($v__m_web__Node_clone_node_self, $v__m_web__Node_clone_node_deep) {
  if (++R.calls.depth > 10000) R.stackTrap($w1400);
  R.calls.last = $w1400;
  try {
    return R.struct("web::Node", { h: $f_web__web_clone(R.readField(R.deref($v__m_web__Node_clone_node_self), "h", $w1398), $v__m_web__Node_clone_node_deep, $w1399) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_parent($v__m_web__Node_parent_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1403);
  R.calls.last = $w1403;
  try {
    return $f_web__opt_node($f_web__web_parent(R.readField(R.deref($v__m_web__Node_parent_self), "h", $w1401), $w1402));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_children($v__m_web__Node_children_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1406);
  R.calls.last = $w1406;
  try {
    return $f_web__nodes_of($f_web__web_children(R.readField(R.deref($v__m_web__Node_children_self), "h", $w1404), $w1405));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_first_child($v__m_web__Node_first_child_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1409);
  R.calls.last = $w1409;
  try {
    return $f_web__opt_node($f_web__web_first_child(R.readField(R.deref($v__m_web__Node_first_child_self), "h", $w1407), $w1408));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_next_sibling($v__m_web__Node_next_sibling_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1412);
  R.calls.last = $w1412;
  try {
    return $f_web__opt_node($f_web__web_next_sibling(R.readField(R.deref($v__m_web__Node_next_sibling_self), "h", $w1410), $w1411));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_prev_sibling($v__m_web__Node_prev_sibling_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1415);
  R.calls.last = $w1415;
  try {
    return $f_web__opt_node($f_web__web_prev_sibling(R.readField(R.deref($v__m_web__Node_prev_sibling_self), "h", $w1413), $w1414));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_contains($v__m_web__Node_contains_self, $v__m_web__Node_contains_other) {
  if (++R.calls.depth > 10000) R.stackTrap($w1419);
  R.calls.last = $w1419;
  try {
    return $f_web__web_contains(R.readField(R.deref($v__m_web__Node_contains_self), "h", $w1416), R.readField($v__m_web__Node_contains_other, "h", $w1417), $w1418);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_release($v__m_web__Node_release_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1422);
  R.calls.last = $w1422;
  try {
    $f_web__web_release(R.readField(R.deref($v__m_web__Node_release_self), "h", $w1420), $w1421);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_set_text($v__m_web__Node_set_text_self, $v__m_web__Node_set_text_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w1425);
  R.calls.last = $w1425;
  try {
    $f_web__web_set_text(R.readField(R.deref($v__m_web__Node_set_text_self), "h", $w1423), $v__m_web__Node_set_text_s, $w1424);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_text($v__m_web__Node_text_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1428);
  R.calls.last = $w1428;
  try {
    return $f_web__web_get_text(R.readField(R.deref($v__m_web__Node_text_self), "h", $w1426), $w1427);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_set_html($v__m_web__Node_set_html_self, $v__m_web__Node_set_html_html) {
  if (++R.calls.depth > 10000) R.stackTrap($w1431);
  R.calls.last = $w1431;
  try {
    $f_web__web_set_html(R.readField(R.deref($v__m_web__Node_set_html_self), "h", $w1429), $v__m_web__Node_set_html_html, $w1430);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_append_html($v__m_web__Node_append_html_self, $v__m_web__Node_append_html_html) {
  if (++R.calls.depth > 10000) R.stackTrap($w1434);
  R.calls.last = $w1434;
  try {
    $f_web__web_append_html(R.readField(R.deref($v__m_web__Node_append_html_self), "h", $w1432), $v__m_web__Node_append_html_html, $w1433);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_prepend_html($v__m_web__Node_prepend_html_self, $v__m_web__Node_prepend_html_html) {
  if (++R.calls.depth > 10000) R.stackTrap($w1437);
  R.calls.last = $w1437;
  try {
    $f_web__web_prepend_html(R.readField(R.deref($v__m_web__Node_prepend_html_self), "h", $w1435), $v__m_web__Node_prepend_html_html, $w1436);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_set_html_unsafe($v__m_web__Node_set_html_unsafe_self, $v__m_web__Node_set_html_unsafe_html) {
  if (++R.calls.depth > 10000) R.stackTrap($w1440);
  R.calls.last = $w1440;
  try {
    $f_web__web_set_html_raw(R.readField(R.deref($v__m_web__Node_set_html_unsafe_self), "h", $w1438), $v__m_web__Node_set_html_unsafe_html, $w1439);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_html($v__m_web__Node_html_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1443);
  R.calls.last = $w1443;
  try {
    return $f_web__web_get_html(R.readField(R.deref($v__m_web__Node_html_self), "h", $w1441), $w1442);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_set_attr($v__m_web__Node_set_attr_self, $v__m_web__Node_set_attr_name, $v__m_web__Node_set_attr_value) {
  if (++R.calls.depth > 10000) R.stackTrap($w1446);
  R.calls.last = $w1446;
  try {
    $f_web__web_set_attr(R.readField(R.deref($v__m_web__Node_set_attr_self), "h", $w1444), $v__m_web__Node_set_attr_name, $v__m_web__Node_set_attr_value, $w1445);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_attr($v__m_web__Node_attr_self, $v__m_web__Node_attr_name) {
  if (++R.calls.depth > 10000) R.stackTrap($w1451);
  R.calls.last = $w1451;
  try {
    if (!($f_web__web_has_attr(R.readField(R.deref($v__m_web__Node_attr_self), "h", $w1447), $v__m_web__Node_attr_name, $w1448))) {
        return null;
    }
    return $f_web__web_get_attr(R.readField(R.deref($v__m_web__Node_attr_self), "h", $w1449), $v__m_web__Node_attr_name, $w1450);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_has_attr($v__m_web__Node_has_attr_self, $v__m_web__Node_has_attr_name) {
  if (++R.calls.depth > 10000) R.stackTrap($w1454);
  R.calls.last = $w1454;
  try {
    return $f_web__web_has_attr(R.readField(R.deref($v__m_web__Node_has_attr_self), "h", $w1452), $v__m_web__Node_has_attr_name, $w1453);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_remove_attr($v__m_web__Node_remove_attr_self, $v__m_web__Node_remove_attr_name) {
  if (++R.calls.depth > 10000) R.stackTrap($w1457);
  R.calls.last = $w1457;
  try {
    $f_web__web_remove_attr(R.readField(R.deref($v__m_web__Node_remove_attr_self), "h", $w1455), $v__m_web__Node_remove_attr_name, $w1456);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_set_id($v__m_web__Node_set_id_self, $v__m_web__Node_set_id_id) {
  if (++R.calls.depth > 10000) R.stackTrap($w1460);
  R.calls.last = $w1460;
  try {
    $f_web__web_set_attr(R.readField(R.deref($v__m_web__Node_set_id_self), "h", $w1458), "id", $v__m_web__Node_set_id_id, $w1459);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_add_class($v__m_web__Node_add_class_self, $v__m_web__Node_add_class_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w1463);
  R.calls.last = $w1463;
  try {
    $f_web__web_class_add(R.readField(R.deref($v__m_web__Node_add_class_self), "h", $w1461), $v__m_web__Node_add_class_c, $w1462);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_remove_class($v__m_web__Node_remove_class_self, $v__m_web__Node_remove_class_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w1466);
  R.calls.last = $w1466;
  try {
    $f_web__web_class_remove(R.readField(R.deref($v__m_web__Node_remove_class_self), "h", $w1464), $v__m_web__Node_remove_class_c, $w1465);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_toggle_class($v__m_web__Node_toggle_class_self, $v__m_web__Node_toggle_class_c, $v__m_web__Node_toggle_class_on) {
  if (++R.calls.depth > 10000) R.stackTrap($w1469);
  R.calls.last = $w1469;
  try {
    return $f_web__web_class_toggle(R.readField(R.deref($v__m_web__Node_toggle_class_self), "h", $w1467), $v__m_web__Node_toggle_class_c, $v__m_web__Node_toggle_class_on, $w1468);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_has_class($v__m_web__Node_has_class_self, $v__m_web__Node_has_class_c) {
  if (++R.calls.depth > 10000) R.stackTrap($w1472);
  R.calls.last = $w1472;
  try {
    return $f_web__web_class_has(R.readField(R.deref($v__m_web__Node_has_class_self), "h", $w1470), $v__m_web__Node_has_class_c, $w1471);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_set_style($v__m_web__Node_set_style_self, $v__m_web__Node_set_style_name, $v__m_web__Node_set_style_value) {
  if (++R.calls.depth > 10000) R.stackTrap($w1475);
  R.calls.last = $w1475;
  try {
    $f_web__web_set_style(R.readField(R.deref($v__m_web__Node_set_style_self), "h", $w1473), $v__m_web__Node_set_style_name, $v__m_web__Node_set_style_value, $w1474);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_style($v__m_web__Node_style_self, $v__m_web__Node_style_name) {
  if (++R.calls.depth > 10000) R.stackTrap($w1478);
  R.calls.last = $w1478;
  try {
    return $f_web__web_get_style(R.readField(R.deref($v__m_web__Node_style_self), "h", $w1476), $v__m_web__Node_style_name, $w1477);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_computed_style($v__m_web__Node_computed_style_self, $v__m_web__Node_computed_style_name) {
  if (++R.calls.depth > 10000) R.stackTrap($w1481);
  R.calls.last = $w1481;
  try {
    return $f_web__web_computed_style(R.readField(R.deref($v__m_web__Node_computed_style_self), "h", $w1479), $v__m_web__Node_computed_style_name, $w1480);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_remove_style($v__m_web__Node_remove_style_self, $v__m_web__Node_remove_style_name) {
  if (++R.calls.depth > 10000) R.stackTrap($w1484);
  R.calls.last = $w1484;
  try {
    $f_web__web_remove_style(R.readField(R.deref($v__m_web__Node_remove_style_self), "h", $w1482), $v__m_web__Node_remove_style_name, $w1483);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_set_data($v__m_web__Node_set_data_self, $v__m_web__Node_set_data_key, $v__m_web__Node_set_data_value) {
  if (++R.calls.depth > 10000) R.stackTrap($w1487);
  R.calls.last = $w1487;
  try {
    $f_web__web_dataset_set(R.readField(R.deref($v__m_web__Node_set_data_self), "h", $w1485), $v__m_web__Node_set_data_key, $v__m_web__Node_set_data_value, $w1486);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_data($v__m_web__Node_data_self, $v__m_web__Node_data_key) {
  if (++R.calls.depth > 10000) R.stackTrap($w1490);
  R.calls.last = $w1490;
  try {
    return $f_web__web_dataset_get(R.readField(R.deref($v__m_web__Node_data_self), "h", $w1488), $v__m_web__Node_data_key, $w1489);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_value($v__m_web__Node_value_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1493);
  R.calls.last = $w1493;
  try {
    return $f_web__web_prop_str(R.readField(R.deref($v__m_web__Node_value_self), "h", $w1491), "value", $w1492);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_set_value($v__m_web__Node_set_value_self, $v__m_web__Node_set_value_s) {
  if (++R.calls.depth > 10000) R.stackTrap($w1496);
  R.calls.last = $w1496;
  try {
    $f_web__web_set_prop_str(R.readField(R.deref($v__m_web__Node_set_value_self), "h", $w1494), "value", $v__m_web__Node_set_value_s, $w1495);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_checked($v__m_web__Node_checked_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1499);
  R.calls.last = $w1499;
  try {
    return $f_web__web_prop_bool(R.readField(R.deref($v__m_web__Node_checked_self), "h", $w1497), "checked", $w1498);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_set_checked($v__m_web__Node_set_checked_self, $v__m_web__Node_set_checked_b) {
  if (++R.calls.depth > 10000) R.stackTrap($w1502);
  R.calls.last = $w1502;
  try {
    $f_web__web_set_prop_bool(R.readField(R.deref($v__m_web__Node_set_checked_self), "h", $w1500), "checked", $v__m_web__Node_set_checked_b, $w1501);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_disabled($v__m_web__Node_disabled_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1505);
  R.calls.last = $w1505;
  try {
    return $f_web__web_prop_bool(R.readField(R.deref($v__m_web__Node_disabled_self), "h", $w1503), "disabled", $w1504);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_set_disabled($v__m_web__Node_set_disabled_self, $v__m_web__Node_set_disabled_b) {
  if (++R.calls.depth > 10000) R.stackTrap($w1508);
  R.calls.last = $w1508;
  try {
    $f_web__web_set_prop_bool(R.readField(R.deref($v__m_web__Node_set_disabled_self), "h", $w1506), "disabled", $v__m_web__Node_set_disabled_b, $w1507);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_focus($v__m_web__Node_focus_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1511);
  R.calls.last = $w1511;
  try {
    $f_web__web_call(R.readField(R.deref($v__m_web__Node_focus_self), "h", $w1509), "focus", "", $w1510);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_blur($v__m_web__Node_blur_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1514);
  R.calls.last = $w1514;
  try {
    $f_web__web_call(R.readField(R.deref($v__m_web__Node_blur_self), "h", $w1512), "blur", "", $w1513);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_click($v__m_web__Node_click_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1517);
  R.calls.last = $w1517;
  try {
    $f_web__web_call(R.readField(R.deref($v__m_web__Node_click_self), "h", $w1515), "click", "", $w1516);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_select_text($v__m_web__Node_select_text_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1520);
  R.calls.last = $w1520;
  try {
    $f_web__web_call(R.readField(R.deref($v__m_web__Node_select_text_self), "h", $w1518), "select", "", $w1519);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_prop($v__m_web__Node_prop_self, $v__m_web__Node_prop_name) {
  if (++R.calls.depth > 10000) R.stackTrap($w1523);
  R.calls.last = $w1523;
  try {
    return $f_web__web_prop_str(R.readField(R.deref($v__m_web__Node_prop_self), "h", $w1521), $v__m_web__Node_prop_name, $w1522);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_prop_num($v__m_web__Node_prop_num_self, $v__m_web__Node_prop_num_name) {
  if (++R.calls.depth > 10000) R.stackTrap($w1526);
  R.calls.last = $w1526;
  try {
    return $f_web__web_prop_num(R.readField(R.deref($v__m_web__Node_prop_num_self), "h", $w1524), $v__m_web__Node_prop_num_name, $w1525);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_prop_bool($v__m_web__Node_prop_bool_self, $v__m_web__Node_prop_bool_name) {
  if (++R.calls.depth > 10000) R.stackTrap($w1529);
  R.calls.last = $w1529;
  try {
    return $f_web__web_prop_bool(R.readField(R.deref($v__m_web__Node_prop_bool_self), "h", $w1527), $v__m_web__Node_prop_bool_name, $w1528);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_set_prop($v__m_web__Node_set_prop_self, $v__m_web__Node_set_prop_name, $v__m_web__Node_set_prop_v) {
  if (++R.calls.depth > 10000) R.stackTrap($w1532);
  R.calls.last = $w1532;
  try {
    $f_web__web_set_prop_str(R.readField(R.deref($v__m_web__Node_set_prop_self), "h", $w1530), $v__m_web__Node_set_prop_name, $v__m_web__Node_set_prop_v, $w1531);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_set_prop_num($v__m_web__Node_set_prop_num_self, $v__m_web__Node_set_prop_num_name, $v__m_web__Node_set_prop_num_v) {
  if (++R.calls.depth > 10000) R.stackTrap($w1535);
  R.calls.last = $w1535;
  try {
    $f_web__web_set_prop_num(R.readField(R.deref($v__m_web__Node_set_prop_num_self), "h", $w1533), $v__m_web__Node_set_prop_num_name, $v__m_web__Node_set_prop_num_v, $w1534);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_set_prop_bool($v__m_web__Node_set_prop_bool_self, $v__m_web__Node_set_prop_bool_name, $v__m_web__Node_set_prop_bool_v) {
  if (++R.calls.depth > 10000) R.stackTrap($w1538);
  R.calls.last = $w1538;
  try {
    $f_web__web_set_prop_bool(R.readField(R.deref($v__m_web__Node_set_prop_bool_self), "h", $w1536), $v__m_web__Node_set_prop_bool_name, $v__m_web__Node_set_prop_bool_v, $w1537);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_call($v__m_web__Node_call_self, $v__m_web__Node_call_method) {
  if (++R.calls.depth > 10000) R.stackTrap($w1541);
  R.calls.last = $w1541;
  try {
    $f_web__web_call(R.readField(R.deref($v__m_web__Node_call_self), "h", $w1539), $v__m_web__Node_call_method, "", $w1540);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_call_with($v__m_web__Node_call_with_self, $v__m_web__Node_call_with_method, $v__m_web__Node_call_with_arg) {
  if (++R.calls.depth > 10000) R.stackTrap($w1544);
  R.calls.last = $w1544;
  try {
    $f_web__web_call(R.readField(R.deref($v__m_web__Node_call_with_self), "h", $w1542), $v__m_web__Node_call_with_method, $v__m_web__Node_call_with_arg, $w1543);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_x($v__m_web__Node_x_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1547);
  R.calls.last = $w1547;
  try {
    return $f_web__web_rect(R.readField(R.deref($v__m_web__Node_x_self), "h", $w1545), 0n, $w1546);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_y($v__m_web__Node_y_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1550);
  R.calls.last = $w1550;
  try {
    return $f_web__web_rect(R.readField(R.deref($v__m_web__Node_y_self), "h", $w1548), 1n, $w1549);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_width($v__m_web__Node_width_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1553);
  R.calls.last = $w1553;
  try {
    return $f_web__web_rect(R.readField(R.deref($v__m_web__Node_width_self), "h", $w1551), 2n, $w1552);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_height($v__m_web__Node_height_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1556);
  R.calls.last = $w1556;
  try {
    return $f_web__web_rect(R.readField(R.deref($v__m_web__Node_height_self), "h", $w1554), 3n, $w1555);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_scroll_into_view($v__m_web__Node_scroll_into_view_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1559);
  R.calls.last = $w1559;
  try {
    $f_web__web_scroll_into_view(R.readField(R.deref($v__m_web__Node_scroll_into_view_self), "h", $w1557), $w1558);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_form_values($v__m_web__Node_form_values_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1562);
  R.calls.last = $w1562;
  try {
    return $f_web__pairs_of($f_web__web_form_pairs(R.readField(R.deref($v__m_web__Node_form_values_self), "h", $w1560), $w1561));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_form_get($v__m_web__Node_form_get_self, $v__m_web__Node_form_get_name) {
  if (++R.calls.depth > 10000) R.stackTrap($w1563);
  R.calls.last = $w1563;
  try {
    {
      const $it1 = R.deref($m_web__Node_form_values($v__m_web__Node_form_get_self)).$vec.slice();
      for (const $el2 of $it1) {
        const $v_1_p_276 = R.clone($el2);
      if (R.deepEq($v_1_p_276.$t[0], $v__m_web__Node_form_get_name)) {
          return $v_1_p_276.$t[1];
      }
      }
    }
    return null;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_is_valid($v__m_web__Node_is_valid_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1566);
  R.calls.last = $w1566;
  try {
    return $f_web__web_form_valid(R.readField(R.deref($v__m_web__Node_is_valid_self), "h", $w1564), $w1565);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_validation_message($v__m_web__Node_validation_message_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1569);
  R.calls.last = $w1569;
  try {
    return $f_web__web_form_message(R.readField(R.deref($v__m_web__Node_validation_message_self), "h", $w1567), $w1568);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_reset($v__m_web__Node_reset_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1572);
  R.calls.last = $w1572;
  try {
    $f_web__web_call(R.readField(R.deref($v__m_web__Node_reset_self), "h", $w1570), "reset", "", $w1571);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_files($v__m_web__Node_files_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1578);
  R.calls.last = $w1578;
  try {
    let $v_1_out_277 = R.vec_new();
    let $v_1_n_278 = Number($f_web__web_input_files(R.readField(R.deref($v__m_web__Node_files_self), "h", $w1573), $w1574));
    let $v_1_i_279 = 0;
    while (($v_1_i_279 < $v_1_n_278)) {
      R.vec_push(R.ref(() => $v_1_out_277, ($x) => { $v_1_out_277 = $x; }), R.struct("web::File", { h: $f_web__web_input_file(R.readField(R.deref($v__m_web__Node_files_self), "h", $w1575), BigInt($v_1_i_279), $w1576) }));
      $v_1_i_279 = R.ckN($v_1_i_279 + 1, -2147483648, 2147483647, "int32", $w1577);
    }
    return $v_1_out_277;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_on($v__m_web__Node_on_self, $v__m_web__Node_on_kind, $v__m_web__Node_on_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w1579);
  R.calls.last = $w1579;
  try {
    return $f_web__on(R.clone(R.deref($v__m_web__Node_on_self)), $v__m_web__Node_on_kind, $v__m_web__Node_on_f);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_on_opts($v__m_web__Node_on_opts_self, $v__m_web__Node_on_opts_kind, $v__m_web__Node_on_opts_opts, $v__m_web__Node_on_opts_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w1580);
  R.calls.last = $w1580;
  try {
    return $f_web__on_opts(R.clone(R.deref($v__m_web__Node_on_opts_self)), $v__m_web__Node_on_opts_kind, $v__m_web__Node_on_opts_opts, $v__m_web__Node_on_opts_f);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_on_click($v__m_web__Node_on_click_self, $v__m_web__Node_on_click_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w1581);
  R.calls.last = $w1581;
  try {
    return $f_web__on(R.clone(R.deref($v__m_web__Node_on_click_self)), "click", $v__m_web__Node_on_click_f);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_on_input($v__m_web__Node_on_input_self, $v__m_web__Node_on_input_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w1582);
  R.calls.last = $w1582;
  try {
    return $f_web__on(R.clone(R.deref($v__m_web__Node_on_input_self)), "input", $v__m_web__Node_on_input_f);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_on_change($v__m_web__Node_on_change_self, $v__m_web__Node_on_change_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w1583);
  R.calls.last = $w1583;
  try {
    return $f_web__on(R.clone(R.deref($v__m_web__Node_on_change_self)), "change", $v__m_web__Node_on_change_f);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_on_submit($v__m_web__Node_on_submit_self, $v__m_web__Node_on_submit_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w1584);
  R.calls.last = $w1584;
  try {
    return $f_web__on(R.clone(R.deref($v__m_web__Node_on_submit_self)), "submit", $v__m_web__Node_on_submit_f);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Node_on_key($v__m_web__Node_on_key_self, $v__m_web__Node_on_key_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w1585);
  R.calls.last = $w1585;
  try {
    return $f_web__on(R.clone(R.deref($v__m_web__Node_on_key_self)), "keydown", $v__m_web__Node_on_key_f);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_kind($v__m_web__Event_kind_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1587);
  R.calls.last = $w1587;
  try {
    return R.readField(R.deref($v__m_web__Event_kind_self), "kind", $w1586);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_key($v__m_web__Event_key_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1589);
  R.calls.last = $w1589;
  try {
    return $f_web__web_ev_str("key", $w1588);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_code($v__m_web__Event_code_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1591);
  R.calls.last = $w1591;
  try {
    return $f_web__web_ev_str("code", $w1590);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_ctrl($v__m_web__Event_ctrl_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1593);
  R.calls.last = $w1593;
  try {
    return $f_web__web_ev_bool("ctrlKey", $w1592);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_shift($v__m_web__Event_shift_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1595);
  R.calls.last = $w1595;
  try {
    return $f_web__web_ev_bool("shiftKey", $w1594);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_alt($v__m_web__Event_alt_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1597);
  R.calls.last = $w1597;
  try {
    return $f_web__web_ev_bool("altKey", $w1596);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_meta($v__m_web__Event_meta_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1599);
  R.calls.last = $w1599;
  try {
    return $f_web__web_ev_bool("metaKey", $w1598);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_repeat($v__m_web__Event_repeat_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1601);
  R.calls.last = $w1601;
  try {
    return $f_web__web_ev_bool("repeat", $w1600);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_x($v__m_web__Event_x_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1603);
  R.calls.last = $w1603;
  try {
    return $f_web__web_ev_num("clientX", $w1602);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_y($v__m_web__Event_y_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1605);
  R.calls.last = $w1605;
  try {
    return $f_web__web_ev_num("clientY", $w1604);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_page_x($v__m_web__Event_page_x_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1607);
  R.calls.last = $w1607;
  try {
    return $f_web__web_ev_num("pageX", $w1606);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_page_y($v__m_web__Event_page_y_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1609);
  R.calls.last = $w1609;
  try {
    return $f_web__web_ev_num("pageY", $w1608);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_offset_x($v__m_web__Event_offset_x_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1611);
  R.calls.last = $w1611;
  try {
    return $f_web__web_ev_num("offsetX", $w1610);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_offset_y($v__m_web__Event_offset_y_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1613);
  R.calls.last = $w1613;
  try {
    return $f_web__web_ev_num("offsetY", $w1612);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_movement_x($v__m_web__Event_movement_x_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1615);
  R.calls.last = $w1615;
  try {
    return $f_web__web_ev_num("movementX", $w1614);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_movement_y($v__m_web__Event_movement_y_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1617);
  R.calls.last = $w1617;
  try {
    return $f_web__web_ev_num("movementY", $w1616);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_button($v__m_web__Event_button_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1620);
  R.calls.last = $w1620;
  try {
    return R.castFloatToInt($f_web__web_ev_num("button", $w1618), "int32", $w1619);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_buttons($v__m_web__Event_buttons_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1623);
  R.calls.last = $w1623;
  try {
    return R.castFloatToInt($f_web__web_ev_num("buttons", $w1621), "int32", $w1622);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_pointer_id($v__m_web__Event_pointer_id_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1626);
  R.calls.last = $w1626;
  try {
    return R.castFloatToInt($f_web__web_ev_num("pointerId", $w1624), "int32", $w1625);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_pointer_type($v__m_web__Event_pointer_type_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1628);
  R.calls.last = $w1628;
  try {
    return $f_web__web_ev_str("pointerType", $w1627);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_pressure($v__m_web__Event_pressure_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1630);
  R.calls.last = $w1630;
  try {
    return $f_web__web_ev_num("pressure", $w1629);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_delta_x($v__m_web__Event_delta_x_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1632);
  R.calls.last = $w1632;
  try {
    return $f_web__web_ev_num("deltaX", $w1631);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_delta_y($v__m_web__Event_delta_y_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1634);
  R.calls.last = $w1634;
  try {
    return $f_web__web_ev_num("deltaY", $w1633);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_data($v__m_web__Event_data_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1636);
  R.calls.last = $w1636;
  try {
    return $f_web__web_ev_str("data", $w1635);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_input_type($v__m_web__Event_input_type_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1638);
  R.calls.last = $w1638;
  try {
    return $f_web__web_ev_str("inputType", $w1637);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_touch_count($v__m_web__Event_touch_count_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1640);
  R.calls.last = $w1640;
  try {
    return $f_web__web_ev_touch_count(0n, $w1639);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_touch_x($v__m_web__Event_touch_x_self, $v__m_web__Event_touch_x_i) {
  if (++R.calls.depth > 10000) R.stackTrap($w1642);
  R.calls.last = $w1642;
  try {
    return $f_web__web_ev_touch(0n, $v__m_web__Event_touch_x_i, "clientX", $w1641);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_touch_y($v__m_web__Event_touch_y_self, $v__m_web__Event_touch_y_i) {
  if (++R.calls.depth > 10000) R.stackTrap($w1644);
  R.calls.last = $w1644;
  try {
    return $f_web__web_ev_touch(0n, $v__m_web__Event_touch_y_i, "clientY", $w1643);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_changed_count($v__m_web__Event_changed_count_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1646);
  R.calls.last = $w1646;
  try {
    return $f_web__web_ev_touch_count(1n, $w1645);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_changed_x($v__m_web__Event_changed_x_self, $v__m_web__Event_changed_x_i) {
  if (++R.calls.depth > 10000) R.stackTrap($w1648);
  R.calls.last = $w1648;
  try {
    return $f_web__web_ev_touch(1n, $v__m_web__Event_changed_x_i, "clientX", $w1647);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_changed_y($v__m_web__Event_changed_y_self, $v__m_web__Event_changed_y_i) {
  if (++R.calls.depth > 10000) R.stackTrap($w1650);
  R.calls.last = $w1650;
  try {
    return $f_web__web_ev_touch(1n, $v__m_web__Event_changed_y_i, "clientY", $w1649);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_target($v__m_web__Event_target_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1652);
  R.calls.last = $w1652;
  try {
    return R.struct("web::Node", { h: $f_web__web_ev_target($w1651) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_current($v__m_web__Event_current_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1654);
  R.calls.last = $w1654;
  try {
    return R.struct("web::Node", { h: $f_web__web_ev_current($w1653) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_value($v__m_web__Event_value_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1657);
  R.calls.last = $w1657;
  try {
    return $f_web__web_prop_str($f_web__web_ev_target($w1655), "value", $w1656);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_checked($v__m_web__Event_checked_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1660);
  R.calls.last = $w1660;
  try {
    return $f_web__web_prop_bool($f_web__web_ev_target($w1658), "checked", $w1659);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_prevent_default($v__m_web__Event_prevent_default_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1662);
  R.calls.last = $w1662;
  try {
    $f_web__web_ev_prevent($w1661);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_stop_propagation($v__m_web__Event_stop_propagation_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1664);
  R.calls.last = $w1664;
  try {
    $f_web__web_ev_stop($w1663);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_stop_immediate($v__m_web__Event_stop_immediate_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1666);
  R.calls.last = $w1666;
  try {
    $f_web__web_ev_stop_now($w1665);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_default_prevented($v__m_web__Event_default_prevented_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1668);
  R.calls.last = $w1668;
  try {
    return $f_web__web_ev_bool("defaultPrevented", $w1667);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_drag_data($v__m_web__Event_drag_data_self, $v__m_web__Event_drag_data_mime) {
  if (++R.calls.depth > 10000) R.stackTrap($w1670);
  R.calls.last = $w1670;
  try {
    return $f_web__web_ev_dt_get($v__m_web__Event_drag_data_mime, $w1669);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_set_drag_data($v__m_web__Event_set_drag_data_self, $v__m_web__Event_set_drag_data_mime, $v__m_web__Event_set_drag_data_v) {
  if (++R.calls.depth > 10000) R.stackTrap($w1672);
  R.calls.last = $w1672;
  try {
    $f_web__web_ev_dt_set($v__m_web__Event_set_drag_data_mime, $v__m_web__Event_set_drag_data_v, $w1671);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_set_drag_effect($v__m_web__Event_set_drag_effect_self, $v__m_web__Event_set_drag_effect_effect) {
  if (++R.calls.depth > 10000) R.stackTrap($w1674);
  R.calls.last = $w1674;
  try {
    $f_web__web_ev_dt_effect($v__m_web__Event_set_drag_effect_effect, $w1673);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_dropped_files($v__m_web__Event_dropped_files_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1678);
  R.calls.last = $w1678;
  try {
    let $v_1_out_280 = R.vec_new();
    let $v_1_n_281 = Number($f_web__web_ev_dt_files($w1675));
    let $v_1_i_282 = 0;
    while (($v_1_i_282 < $v_1_n_281)) {
      R.vec_push(R.ref(() => $v_1_out_280, ($x) => { $v_1_out_280 = $x; }), R.struct("web::File", { h: $f_web__web_ev_dt_file(BigInt($v_1_i_282), $w1676) }));
      $v_1_i_282 = R.ckN($v_1_i_282 + 1, -2147483648, 2147483647, "int32", $w1677);
    }
    return $v_1_out_280;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_pasted_text($v__m_web__Event_pasted_text_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1680);
  R.calls.last = $w1680;
  try {
    return $f_web__web_ev_clip_get("text/plain", $w1679);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_old_value($v__m_web__Event_old_value_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1682);
  R.calls.last = $w1682;
  try {
    return $f_web__web_ev_str("oldValue", $w1681);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Event_new_value($v__m_web__Event_new_value_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1684);
  R.calls.last = $w1684;
  try {
    return $f_web__web_ev_str("newValue", $w1683);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Listener_remove($v__m_web__Listener_remove_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1687);
  R.calls.last = $w1687;
  try {
    $f_web__web_off(R.readField(R.deref($v__m_web__Listener_remove_self), "id", $w1685), $w1686);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Timer_cancel($v__m_web__Timer_cancel_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1690);
  R.calls.last = $w1690;
  try {
    $f_web__web_clear_timer(R.readField(R.deref($v__m_web__Timer_cancel_self), "id", $w1688), $w1689);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Request_with_header($v__m_web__Request_with_header_self, $v__m_web__Request_with_header_name, $v__m_web__Request_with_header_value) {
  if (++R.calls.depth > 10000) R.stackTrap($w1696);
  R.calls.last = $w1696;
  try {
    return R.struct("web::Request", { method: R.readField($v__m_web__Request_with_header_self, "method", $w1691), url: R.readField($v__m_web__Request_with_header_self, "url", $w1692), headers: ((((R.readField($v__m_web__Request_with_header_self, "headers", $w1693) + $v__m_web__Request_with_header_name) + ": ") + $v__m_web__Request_with_header_value) + "\n"), body: R.readField($v__m_web__Request_with_header_self, "body", $w1694), opts: R.readField($v__m_web__Request_with_header_self, "opts", $w1695) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Request_with_body($v__m_web__Request_with_body_self, $v__m_web__Request_with_body_body) {
  if (++R.calls.depth > 10000) R.stackTrap($w1701);
  R.calls.last = $w1701;
  try {
    return R.struct("web::Request", { method: R.readField($v__m_web__Request_with_body_self, "method", $w1697), url: R.readField($v__m_web__Request_with_body_self, "url", $w1698), headers: R.readField($v__m_web__Request_with_body_self, "headers", $w1699), body: $v__m_web__Request_with_body_body, opts: (R.readField($v__m_web__Request_with_body_self, "opts", $w1700) + ";has_body") });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Request_with_opt($v__m_web__Request_with_opt_self, $v__m_web__Request_with_opt_key, $v__m_web__Request_with_opt_value) {
  if (++R.calls.depth > 10000) R.stackTrap($w1707);
  R.calls.last = $w1707;
  try {
    return R.struct("web::Request", { method: R.readField($v__m_web__Request_with_opt_self, "method", $w1702), url: R.readField($v__m_web__Request_with_opt_self, "url", $w1703), headers: R.readField($v__m_web__Request_with_opt_self, "headers", $w1704), body: R.readField($v__m_web__Request_with_opt_self, "body", $w1705), opts: ((((R.readField($v__m_web__Request_with_opt_self, "opts", $w1706) + ";") + $v__m_web__Request_with_opt_key) + "=") + $v__m_web__Request_with_opt_value) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Request_as_binary($v__m_web__Request_as_binary_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1708);
  R.calls.last = $w1708;
  try {
    return $m_web__Request_with_opt($v__m_web__Request_as_binary_self, "binary", "1");
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Request_with_base64_body($v__m_web__Request_with_base64_body_self, $v__m_web__Request_with_base64_body_b64) {
  if (++R.calls.depth > 10000) R.stackTrap($w1713);
  R.calls.last = $w1713;
  try {
    return R.struct("web::Request", { method: R.readField($v__m_web__Request_with_base64_body_self, "method", $w1709), url: R.readField($v__m_web__Request_with_base64_body_self, "url", $w1710), headers: R.readField($v__m_web__Request_with_base64_body_self, "headers", $w1711), body: $v__m_web__Request_with_base64_body_b64, opts: (R.readField($v__m_web__Request_with_base64_body_self, "opts", $w1712) + ";has_body;body_b64=1") });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Request_with_timeout($v__m_web__Request_with_timeout_self, $v__m_web__Request_with_timeout_ms) {
  if (++R.calls.depth > 10000) R.stackTrap($w1714);
  R.calls.last = $w1714;
  try {
    return $m_web__Request_with_opt($v__m_web__Request_with_timeout_self, "timeout", R.to_string($v__m_web__Request_with_timeout_ms));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Request_send($v__m_web__Request_send_self, $v__m_web__Request_send_done) {
  if (++R.calls.depth > 10000) R.stackTrap($w1734);
  R.calls.last = $w1734;
  try {
    $f_web__web_fetch(R.readField($v__m_web__Request_send_self, "method", $w1715), R.readField($v__m_web__Request_send_self, "url", $w1716), R.readField($v__m_web__Request_send_self, "headers", $w1717), R.readField($v__m_web__Request_send_self, "body", $w1718), R.readField($v__m_web__Request_send_self, "opts", $w1719), ($v_2_sid_283) => {
  R.enterCall($w1732);
  const $j1 = R.jenter();
  try {
      let $v_2_id_284 = $f_web__to_i32($v_2_sid_283);
      if ($f_web__web_slot_ok($v_2_id_284, $w1720)) {
          let $v_3_st_285 = R.castFloatToInt($f_web__web_slot_num($v_2_id_284, $w1721), "int32", $w1722);
          let $v_3_r_286 = R.clone(R.struct("web::Response", { status: $v_3_st_285, ok: (($v_3_st_285 >= 200n) && ($v_3_st_285 < 300n)), status_text: $f_web__web_slot_field($v_2_id_284, "statusText", $w1723), url: $f_web__web_slot_field($v_2_id_284, "url", $w1724), body: $f_web__web_slot_text($v_2_id_284, $w1725), headers_json: $f_web__web_slot_field($v_2_id_284, "headers", $w1726) }));
          $f_web__web_slot_free($v_2_id_284, $w1727);
          ($v__m_web__Request_send_done)(R.clone(R.variant("Result<web::Response>", "Ok", [R.clone($v_3_r_286)], $w1728)));
      } else {
          let $v_3_msg_287 = $f_web__web_slot_err($v_2_id_284, $w1729);
          $f_web__web_slot_free($v_2_id_284, $w1730);
          if (R.deepEq($v_3_msg_287, "timeout")) {
              ($v__m_web__Request_send_done)(R.clone($f_web__fail_web__Response_("web::timeout", ("request timed out: " + R.readField($v__m_web__Request_send_self, "url", $w1731)))));
          } else {
              ($v__m_web__Request_send_done)(R.clone($f_web__fail_web__Response_("web::network", $v_3_msg_287)));
          }
      }
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w1733);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Response_text($v__m_web__Response_text_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1736);
  R.calls.last = $w1736;
  try {
    return R.readField(R.deref($v__m_web__Response_text_self), "body", $w1735);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Response_json($v__m_web__Response_json_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1739);
  R.calls.last = $w1739;
  try {
    return R.jsonCall("json::parse", [R.readField(R.deref($v__m_web__Response_json_self), "body", $w1737)], $w1738);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Response_bytes($v__m_web__Response_bytes_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1742);
  R.calls.last = $w1742;
  try {
    return R.binCall("binary::base64_decode", [R.readField(R.deref($v__m_web__Response_bytes_self), "body", $w1740)], $w1741);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Response_header($v__m_web__Response_header_self, $v__m_web__Response_header_name) {
  if (++R.calls.depth > 10000) R.stackTrap($w1751);
  R.calls.last = $w1751;
  try {
    {
      const $match1 = R.deref(R.jsonCall("json::parse", [R.readField(R.deref($v__m_web__Response_header_self), "headers_json", $w1743)], $w1744));
      if (($match1.tag === "Err" && true)) {
        const $v_1_e_288 = R.clone($match1.vals[0]);
          return null;
      }
      else if (($match1.tag === "Ok" && true)) {
        const $v_1_v_289 = R.clone($match1.vals[0]);
          {
            const $match1 = R.deref(R.jsonCall("json::get", [R.ref(() => $v_1_v_289, ($x) => { $v_1_v_289 = $x; }), R.strCall("string::to_lower", [$v__m_web__Response_header_name], $w1745)], $w1746));
            if (($match1 !== null && true)) {
              const $v_2_x_290 = R.clone($match1);
                {
                  const $match1 = R.deref(R.jsonCall("json::as_string", [R.ref(() => $v_2_x_290, ($x) => { $v_2_x_290 = $x; })], $w1747));
                  if (($match1.tag === "Ok" && true)) {
                    const $v_3_s_291 = R.clone($match1.vals[0]);
                      return $v_3_s_291;
                  }
                  else if (($match1.tag === "Err" && true)) {
                    const $v_3_e_292 = R.clone($match1.vals[0]);
                      return null;
                  }
                  else { R.trap('internal', 'match fell through', $w1748); }
                }
            }
            else if (R.deepEq(null, $match1)) {
                return null;
            }
            else { R.trap('internal', 'match fell through', $w1749); }
          }
      }
      else { R.trap('internal', 'match fell through', $w1750); }
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Response_error_for_status($v__m_web__Response_error_for_status_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1756);
  R.calls.last = $w1756;
  try {
    if (R.readField($v__m_web__Response_error_for_status_self, "ok", $w1752)) {
        return R.variant("Result<web::Response>", "Ok", [$v__m_web__Response_error_for_status_self], $w1753);
    }
    return $f_web__fail_web__Response_("web::http", ((("HTTP " + R.to_string(R.readField($v__m_web__Response_error_for_status_self, "status", $w1754))) + " ") + R.readField($v__m_web__Response_error_for_status_self, "status_text", $w1755)));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Socket_on_open($v__m_web__Socket_on_open_self, $v__m_web__Socket_on_open_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w1759);
  R.calls.last = $w1759;
  try {
    $f_web__web_ws_on0(R.readField(R.deref($v__m_web__Socket_on_open_self), "h", $w1757), "open", $v__m_web__Socket_on_open_f, $w1758);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Socket_on_message($v__m_web__Socket_on_message_self, $v__m_web__Socket_on_message_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w1762);
  R.calls.last = $w1762;
  try {
    $f_web__web_ws_on(R.readField(R.deref($v__m_web__Socket_on_message_self), "h", $w1760), "message", $v__m_web__Socket_on_message_f, $w1761);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Socket_on_close($v__m_web__Socket_on_close_self, $v__m_web__Socket_on_close_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w1765);
  R.calls.last = $w1765;
  try {
    $f_web__web_ws_on(R.readField(R.deref($v__m_web__Socket_on_close_self), "h", $w1763), "close", $v__m_web__Socket_on_close_f, $w1764);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Socket_on_error($v__m_web__Socket_on_error_self, $v__m_web__Socket_on_error_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w1768);
  R.calls.last = $w1768;
  try {
    $f_web__web_ws_on0(R.readField(R.deref($v__m_web__Socket_on_error_self), "h", $w1766), "error", $v__m_web__Socket_on_error_f, $w1767);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Socket_send($v__m_web__Socket_send_self, $v__m_web__Socket_send_text) {
  if (++R.calls.depth > 10000) R.stackTrap($w1771);
  R.calls.last = $w1771;
  try {
    return $f_web__web_ws_send(R.readField(R.deref($v__m_web__Socket_send_self), "h", $w1769), $v__m_web__Socket_send_text, $w1770);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Socket_close($v__m_web__Socket_close_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1774);
  R.calls.last = $w1774;
  try {
    $f_web__web_ws_close(R.readField(R.deref($v__m_web__Socket_close_self), "h", $w1772), 1000n, "", $w1773);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Socket_state($v__m_web__Socket_state_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1777);
  R.calls.last = $w1777;
  try {
    return $f_web__web_ws_state(R.readField(R.deref($v__m_web__Socket_state_self), "h", $w1775), $w1776);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Storage_get($v__m_web__Storage_get_self, $v__m_web__Storage_get_key) {
  if (++R.calls.depth > 10000) R.stackTrap($w1782);
  R.calls.last = $w1782;
  try {
    if (!($f_web__web_storage_has(R.readField(R.deref($v__m_web__Storage_get_self), "kind", $w1778), $v__m_web__Storage_get_key, $w1779))) {
        return null;
    }
    return $f_web__web_storage_get(R.readField(R.deref($v__m_web__Storage_get_self), "kind", $w1780), $v__m_web__Storage_get_key, $w1781);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Storage_set($v__m_web__Storage_set_self, $v__m_web__Storage_set_key, $v__m_web__Storage_set_value) {
  if (++R.calls.depth > 10000) R.stackTrap($w1785);
  R.calls.last = $w1785;
  try {
    return $f_web__web_storage_set(R.readField(R.deref($v__m_web__Storage_set_self), "kind", $w1783), $v__m_web__Storage_set_key, $v__m_web__Storage_set_value, $w1784);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Storage_remove($v__m_web__Storage_remove_self, $v__m_web__Storage_remove_key) {
  if (++R.calls.depth > 10000) R.stackTrap($w1788);
  R.calls.last = $w1788;
  try {
    $f_web__web_storage_remove(R.readField(R.deref($v__m_web__Storage_remove_self), "kind", $w1786), $v__m_web__Storage_remove_key, $w1787);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Storage_clear($v__m_web__Storage_clear_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1791);
  R.calls.last = $w1791;
  try {
    $f_web__web_storage_clear(R.readField(R.deref($v__m_web__Storage_clear_self), "kind", $w1789), $w1790);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Storage_len($v__m_web__Storage_len_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1794);
  R.calls.last = $w1794;
  try {
    return $f_web__web_storage_len(R.readField(R.deref($v__m_web__Storage_len_self), "kind", $w1792), $w1793);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Storage_keys($v__m_web__Storage_keys_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1800);
  R.calls.last = $w1800;
  try {
    let $v_1_out_293 = R.vec_new();
    let $v_1_n_294 = Number($f_web__web_storage_len(R.readField(R.deref($v__m_web__Storage_keys_self), "kind", $w1795), $w1796));
    let $v_1_i_295 = 0;
    while (($v_1_i_295 < $v_1_n_294)) {
      R.vec_push(R.ref(() => $v_1_out_293, ($x) => { $v_1_out_293 = $x; }), $f_web__web_storage_key(R.readField(R.deref($v__m_web__Storage_keys_self), "kind", $w1797), BigInt($v_1_i_295), $w1798));
      $v_1_i_295 = R.ckN($v_1_i_295 + 1, -2147483648, 2147483647, "int32", $w1799);
    }
    return $v_1_out_293;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Db_put($v__m_web__Db_put_self, $v__m_web__Db_put_key, $v__m_web__Db_put_value, $v__m_web__Db_put_done) {
  if (++R.calls.depth > 10000) R.stackTrap($w1806);
  R.calls.last = $w1806;
  try {
    $f_web__idb_run(R.readField(R.deref($v__m_web__Db_put_self), "h", $w1801), "put", $v__m_web__Db_put_key, $v__m_web__Db_put_value, ($v_2_r_296) => {
  R.enterCall($w1805);
  const $j2 = R.jenter();
  try {
      {
        const $match1 = R.deref($v_2_r_296);
        if (($match1.tag === "Ok" && true)) {
          const $v_2_s_297 = R.clone($match1.vals[0]);
            ($v__m_web__Db_put_done)(R.clone(R.variant("Result<bool>", "Ok", [true], $w1802)));
        }
        else if (($match1.tag === "Err" && true)) {
          const $v_2_e_298 = R.clone($match1.vals[0]);
            ($v__m_web__Db_put_done)(R.clone(R.variant("Result<bool>", "Err", [R.clone($v_2_e_298)], $w1803)));
        }
        else { R.trap('internal', 'match fell through', $w1804); }
      }
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j2); R.leaveCall(); }
    });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Db_get($v__m_web__Db_get_self, $v__m_web__Db_get_key, $v__m_web__Db_get_done) {
  if (++R.calls.depth > 10000) R.stackTrap($w1815);
  R.calls.last = $w1815;
  try {
    $f_web__idb_run(R.readField(R.deref($v__m_web__Db_get_self), "h", $w1807), "get", $v__m_web__Db_get_key, "", ($v_2_r_299) => {
  R.enterCall($w1814);
  const $j2 = R.jenter();
  try {
      {
        const $match1 = R.deref($v_2_r_299);
        if (($match1.tag === "Ok" && true)) {
          const $v_2_s_300 = R.clone($match1.vals[0]);
            if (R.strCall("string::starts_with", [$v_2_s_300, "1"], $w1808)) {
                ($v__m_web__Db_get_done)(R.clone(R.variant("Result<?string>", "Ok", [$f_web__sub($v_2_s_300, 1n, R.strCall("string::char_len", [$v_2_s_300], $w1809), "")], $w1810)));
            } else {
                ($v__m_web__Db_get_done)(R.clone(R.variant("Result<?string>", "Ok", [R.clone(null)], $w1811)));
            }
        }
        else if (($match1.tag === "Err" && true)) {
          const $v_2_e_301 = R.clone($match1.vals[0]);
            ($v__m_web__Db_get_done)(R.clone(R.variant("Result<?string>", "Err", [R.clone($v_2_e_301)], $w1812)));
        }
        else { R.trap('internal', 'match fell through', $w1813); }
      }
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j2); R.leaveCall(); }
    });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Db_delete($v__m_web__Db_delete_self, $v__m_web__Db_delete_key, $v__m_web__Db_delete_done) {
  if (++R.calls.depth > 10000) R.stackTrap($w1821);
  R.calls.last = $w1821;
  try {
    $f_web__idb_run(R.readField(R.deref($v__m_web__Db_delete_self), "h", $w1816), "delete", $v__m_web__Db_delete_key, "", ($v_2_r_302) => {
  R.enterCall($w1820);
  const $j2 = R.jenter();
  try {
      {
        const $match1 = R.deref($v_2_r_302);
        if (($match1.tag === "Ok" && true)) {
          const $v_2_s_303 = R.clone($match1.vals[0]);
            ($v__m_web__Db_delete_done)(R.clone(R.variant("Result<bool>", "Ok", [true], $w1817)));
        }
        else if (($match1.tag === "Err" && true)) {
          const $v_2_e_304 = R.clone($match1.vals[0]);
            ($v__m_web__Db_delete_done)(R.clone(R.variant("Result<bool>", "Err", [R.clone($v_2_e_304)], $w1818)));
        }
        else { R.trap('internal', 'match fell through', $w1819); }
      }
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j2); R.leaveCall(); }
    });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Db_clear($v__m_web__Db_clear_self, $v__m_web__Db_clear_done) {
  if (++R.calls.depth > 10000) R.stackTrap($w1827);
  R.calls.last = $w1827;
  try {
    $f_web__idb_run(R.readField(R.deref($v__m_web__Db_clear_self), "h", $w1822), "clear", "", "", ($v_2_r_305) => {
  R.enterCall($w1826);
  const $j2 = R.jenter();
  try {
      {
        const $match1 = R.deref($v_2_r_305);
        if (($match1.tag === "Ok" && true)) {
          const $v_2_s_306 = R.clone($match1.vals[0]);
            ($v__m_web__Db_clear_done)(R.clone(R.variant("Result<bool>", "Ok", [true], $w1823)));
        }
        else if (($match1.tag === "Err" && true)) {
          const $v_2_e_307 = R.clone($match1.vals[0]);
            ($v__m_web__Db_clear_done)(R.clone(R.variant("Result<bool>", "Err", [R.clone($v_2_e_307)], $w1824)));
        }
        else { R.trap('internal', 'match fell through', $w1825); }
      }
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j2); R.leaveCall(); }
    });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Db_count($v__m_web__Db_count_self, $v__m_web__Db_count_done) {
  if (++R.calls.depth > 10000) R.stackTrap($w1836);
  R.calls.last = $w1836;
  try {
    $f_web__idb_run(R.readField(R.deref($v__m_web__Db_count_self), "h", $w1828), "count", "", "", ($v_2_r_308) => {
  R.enterCall($w1835);
  const $j2 = R.jenter();
  try {
      {
        const $match1 = R.deref($v_2_r_308);
        if (($match1.tag === "Ok" && true)) {
          const $v_2_s_309 = R.clone($match1.vals[0]);
            {
              const $match1 = R.deref(R.strCall("string::parse_int", [$v_2_s_309], $w1829));
              if (($match1.tag === "Ok" && true)) {
                const $v_3_n_310 = R.clone($match1.vals[0]);
                  ($v__m_web__Db_count_done)(R.clone(R.variant("Result<int64>", "Ok", [$v_3_n_310], $w1830)));
              }
              else if (($match1.tag === "Err" && true)) {
                const $v_3_e_311 = R.clone($match1.vals[0]);
                  ($v__m_web__Db_count_done)(R.clone(R.variant("Result<int64>", "Err", [R.clone($v_3_e_311)], $w1831)));
              }
              else { R.trap('internal', 'match fell through', $w1832); }
            }
        }
        else if (($match1.tag === "Err" && true)) {
          const $v_2_e_312 = R.clone($match1.vals[0]);
            ($v__m_web__Db_count_done)(R.clone(R.variant("Result<int64>", "Err", [R.clone($v_2_e_312)], $w1833)));
        }
        else { R.trap('internal', 'match fell through', $w1834); }
      }
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j2); R.leaveCall(); }
    });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Db_keys($v__m_web__Db_keys_self, $v__m_web__Db_keys_done) {
  if (++R.calls.depth > 10000) R.stackTrap($w1847);
  R.calls.last = $w1847;
  try {
    $f_web__idb_run(R.readField(R.deref($v__m_web__Db_keys_self), "h", $w1837), "keys", "", "", ($v_2_r_313) => {
  R.enterCall($w1846);
  const $j2 = R.jenter();
  try {
      {
        const $match1 = R.deref($v_2_r_313);
        if (($match1.tag === "Ok" && true)) {
          const $v_2_s_314 = R.clone($match1.vals[0]);
            let $v_3_out_315 = R.vec_new();
            {
              const $match1 = R.deref(R.jsonCall("json::parse", [$v_2_s_314], $w1838));
              if (($match1.tag === "Ok" && true)) {
                const $v_3_v_316 = R.clone($match1.vals[0]);
                  let $v_4_n_317 = $f_web__arr_len(R.ref(() => $v_3_v_316, ($x) => { $v_3_v_316 = $x; }));
                  let $v_4_i_318 = 0n;
                  while (($v_4_i_318 < $v_4_n_317)) {
                    R.vec_push(R.ref(() => $v_3_out_315, ($x) => { $v_3_out_315 = $x; }), $f_web__str_at(R.coreCall("core::clone", [R.ref(() => $v_3_v_316, ($x) => { $v_3_v_316 = $x; })], $w1839), $v_4_i_318));
                    $v_4_i_318 = R.addB($v_4_i_318, 1n, 0n, 18446744073709551615n, "uint64", $w1840);
                  }
                  ($v__m_web__Db_keys_done)(R.variant("Result<Vec<string>>", "Ok", [$v_3_out_315], $w1841));
              }
              else if (($match1.tag === "Err" && true)) {
                const $v_3_e_319 = R.clone($match1.vals[0]);
                  ($v__m_web__Db_keys_done)(R.variant("Result<Vec<string>>", "Err", [R.clone($v_3_e_319)], $w1842));
              }
              else { R.trap('internal', 'match fell through', $w1843); }
            }
        }
        else if (($match1.tag === "Err" && true)) {
          const $v_2_e_320 = R.clone($match1.vals[0]);
            ($v__m_web__Db_keys_done)(R.variant("Result<Vec<string>>", "Err", [R.clone($v_2_e_320)], $w1844));
        }
        else { R.trap('internal', 'match fell through', $w1845); }
      }
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j2); R.leaveCall(); }
    });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Route_param($v__m_web__Route_param_self, $v__m_web__Route_param_name) {
  if (++R.calls.depth > 10000) R.stackTrap($w1853);
  R.calls.last = $w1853;
  try {
    let $v_1_i_321 = 0n;
    while (($v_1_i_321 < R.vec_len(R.ref(() => R.deref($v__m_web__Route_param_self).f.names, ($x) => { R.deref($v__m_web__Route_param_self).f.names = $x; })))) {
      if (R.deepEq(R.indexGet(R.readField(R.deref($v__m_web__Route_param_self), "names", $w1848), $v_1_i_321, $w1849), $v__m_web__Route_param_name)) {
          return R.indexGet(R.readField(R.deref($v__m_web__Route_param_self), "values", $w1850), $v_1_i_321, $w1851);
      }
      $v_1_i_321 = R.addB($v_1_i_321, 1n, 0n, 18446744073709551615n, "uint64", $w1852);
    }
    return null;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Route_query_param($v__m_web__Route_query_param_self, $v__m_web__Route_query_param_name) {
  if (++R.calls.depth > 10000) R.stackTrap($w1855);
  R.calls.last = $w1855;
  try {
    {
      const $it1 = R.deref($f_web__parse_query(R.readField(R.deref($v__m_web__Route_query_param_self), "query", $w1854))).$vec.slice();
      for (const $el2 of $it1) {
        const $v_1_p_322 = R.clone($el2);
      if (R.deepEq($v_1_p_322.$t[0], $v__m_web__Route_query_param_name)) {
          return $v_1_p_322.$t[1];
      }
      }
    }
    return null;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Router_add($v__m_web__Router_add_self, $v__m_web__Router_add_pattern, $v__m_web__Router_add_handler) {
  if (++R.calls.depth > 10000) R.stackTrap($w1860);
  R.calls.last = $w1860;
  try {
    let $v_1_ps_323 = R.clone(R.readField($v__m_web__Router_add_self, "patterns", $w1856));
    let $v_1_hs_324 = R.clone(R.readField($v__m_web__Router_add_self, "handlers", $w1857));
    R.vec_push(R.ref(() => $v_1_ps_323, ($x) => { $v_1_ps_323 = $x; }), $v__m_web__Router_add_pattern);
    R.vec_push(R.ref(() => $v_1_hs_324, ($x) => { $v_1_hs_324 = $x; }), $v__m_web__Router_add_handler);
    return R.struct("web::Router", { patterns: $v_1_ps_323, handlers: $v_1_hs_324, missing: R.readField($v__m_web__Router_add_self, "missing", $w1858), hash_mode: R.readField($v__m_web__Router_add_self, "hash_mode", $w1859) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Router_not_found($v__m_web__Router_not_found_self, $v__m_web__Router_not_found_handler) {
  if (++R.calls.depth > 10000) R.stackTrap($w1864);
  R.calls.last = $w1864;
  try {
    return R.struct("web::Router", { patterns: R.readField($v__m_web__Router_not_found_self, "patterns", $w1861), handlers: R.readField($v__m_web__Router_not_found_self, "handlers", $w1862), missing: $v__m_web__Router_not_found_handler, hash_mode: R.readField($v__m_web__Router_not_found_self, "hash_mode", $w1863) });
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Router_dispatch($v__m_web__Router_dispatch_self, $v__m_web__Router_dispatch_full) {
  if (++R.calls.depth > 10000) R.stackTrap($w1873);
  R.calls.last = $w1873;
  try {
    let $v_1_path_325 = $v__m_web__Router_dispatch_full;
    let $v_1_q_326 = "";
    {
      const $match1 = R.deref(R.strCall("string::find", [$v__m_web__Router_dispatch_full, "?"], $w1865));
      if (($match1 !== null && true)) {
        const $v_1_i_327 = R.clone($match1);
          $v_1_path_325 = $f_web__sub($v__m_web__Router_dispatch_full, 0n, $v_1_i_327, $v__m_web__Router_dispatch_full);
          $v_1_q_326 = $f_web__sub($v__m_web__Router_dispatch_full, $v_1_i_327, R.strCall("string::char_len", [$v__m_web__Router_dispatch_full], $w1866), "");
      }
      else if (R.deepEq(null, $match1)) {
      }
    }
    let $v_1_i_328 = 0n;
    while (($v_1_i_328 < R.vec_len(R.ref(() => R.deref($v__m_web__Router_dispatch_self).f.patterns, ($x) => { R.deref($v__m_web__Router_dispatch_self).f.patterns = $x; })))) {
      {
        const $match2 = R.deref($f_web__match_pattern(R.indexGet(R.readField(R.deref($v__m_web__Router_dispatch_self), "patterns", $w1867), $v_1_i_328, $w1868), $v_1_path_325));
        if (($match2 !== null && true)) {
          const $v_1_m_329 = R.clone($match2);
            (R.indexGet(R.readField(R.deref($v__m_web__Router_dispatch_self), "handlers", $w1869), $v_1_i_328, $w1870))(R.struct("web::Route", { path: $v_1_path_325, names: $v_1_m_329.$t[0], values: $v_1_m_329.$t[1], query: $v_1_q_326 }));
            return;
        }
        else if (R.deepEq(null, $match2)) {
        }
      }
      $v_1_i_328 = R.addB($v_1_i_328, 1n, 0n, 18446744073709551615n, "uint64", $w1871);
    }
    (R.readField(R.deref($v__m_web__Router_dispatch_self), "missing", $w1872))(R.struct("web::Route", { path: $v_1_path_325, names: R.vec_new(), values: R.vec_new(), query: $v_1_q_326 }));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Router_current($v__m_web__Router_current_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1881);
  R.calls.last = $w1881;
  try {
    if (R.readField(R.deref($v__m_web__Router_current_self), "hash_mode", $w1874)) {
        let $v_2_h_330 = $f_web__web_loc("hash", $w1875);
        if (R.strCall("string::starts_with", [$v_2_h_330, "#"], $w1876)) {
            $v_2_h_330 = $f_web__sub($v_2_h_330, 1n, R.strCall("string::char_len", [$v_2_h_330], $w1877), "");
        }
        if (R.strCall("string::is_empty", [$v_2_h_330], $w1878)) {
            return "/";
        }
        return $v_2_h_330;
    }
    return ($f_web__web_loc("pathname", $w1879) + $f_web__web_loc("search", $w1880));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Router_start($v__m_web__Router_start_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1904);
  R.calls.last = $w1904;
  try {
    let $v_1_r_331 = $v__m_web__Router_start_self;
    $f_web__web_on(2n, "ruu-route", "", ($v_2_k_332) => {
  R.enterCall($w1882);
  const $j1 = R.jenter();
  try {
      $m_web__Router_dispatch(R.ref(() => $v_1_r_331, ($x) => { $v_1_r_331 = $x; }), $m_web__Router_current(R.ref(() => $v_1_r_331, ($x) => { $v_1_r_331 = $x; })));
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w1883);
    if (R.readField($v_1_r_331, "hash_mode", $w1884)) {
        $f_web__web_on(2n, "hashchange", "", ($v_3_k_333) => {
  R.enterCall($w1885);
  const $j1 = R.jenter();
  try {
        $m_web__Router_dispatch(R.ref(() => $v_1_r_331, ($x) => { $v_1_r_331 = $x; }), $m_web__Router_current(R.ref(() => $v_1_r_331, ($x) => { $v_1_r_331 = $x; })));
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
      }, $w1886);
    } else {
        $f_web__web_on(2n, "popstate", "", ($v_3_k_334) => {
  R.enterCall($w1887);
  const $j1 = R.jenter();
  try {
        $m_web__Router_dispatch(R.ref(() => $v_1_r_331, ($x) => { $v_1_r_331 = $x; }), $m_web__Router_current(R.ref(() => $v_1_r_331, ($x) => { $v_1_r_331 = $x; })));
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
      }, $w1888);
        $f_web__web_on_delegate(1n, "click", "a[href]", "", ($v_3_k_335) => {
  R.enterCall($w1902);
  const $j1 = R.jenter();
  try {
        if (($f_web__web_ev_bool("defaultPrevented", $w1889) || !R.deepEq($f_web__web_ev_num("button", $w1890), 0))) {
            return;
        }
        if (((($f_web__web_ev_bool("ctrlKey", $w1891) || $f_web__web_ev_bool("metaKey", $w1892)) || $f_web__web_ev_bool("shiftKey", $w1893)) || $f_web__web_ev_bool("altKey", $w1894))) {
            return;
        }
        let $v_3_a_336 = $f_web__web_ev_current($w1895);
        if (($f_web__web_has_attr($v_3_a_336, "target", $w1896) || $f_web__web_has_attr($v_3_a_336, "download", $w1897))) {
            return;
        }
        let $v_3_href_337 = $f_web__web_get_attr($v_3_a_336, "href", $w1898);
        if ((!(R.strCall("string::starts_with", [$v_3_href_337, "/"], $w1899)) || R.strCall("string::starts_with", [$v_3_href_337, "//"], $w1900))) {
            return;
        }
        $f_web__web_ev_prevent($w1901);
        $f_web__navigate($v_3_href_337);
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
      }, $w1903);
    }
    $m_web__Router_dispatch(R.ref(() => $v_1_r_331, ($x) => { $v_1_r_331 = $x; }), $m_web__Router_current(R.ref(() => $v_1_r_331, ($x) => { $v_1_r_331 = $x; })));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__File_name($v__m_web__File_name_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1907);
  R.calls.last = $w1907;
  try {
    return $f_web__web_file_name(R.readField(R.deref($v__m_web__File_name_self), "h", $w1905), $w1906);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__File_size($v__m_web__File_size_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1910);
  R.calls.last = $w1910;
  try {
    return $f_web__web_file_size(R.readField(R.deref($v__m_web__File_size_self), "h", $w1908), $w1909);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__File_mime($v__m_web__File_mime_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1913);
  R.calls.last = $w1913;
  try {
    return $f_web__web_file_type(R.readField(R.deref($v__m_web__File_mime_self), "h", $w1911), $w1912);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__File_read_text($v__m_web__File_read_text_self, $v__m_web__File_read_text_done) {
  if (++R.calls.depth > 10000) R.stackTrap($w1915);
  R.calls.last = $w1915;
  try {
    $f_web__file_read(R.readField(R.deref($v__m_web__File_read_text_self), "h", $w1914), "text", $v__m_web__File_read_text_done);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__File_read_base64($v__m_web__File_read_base64_self, $v__m_web__File_read_base64_done) {
  if (++R.calls.depth > 10000) R.stackTrap($w1917);
  R.calls.last = $w1917;
  try {
    $f_web__file_read(R.readField(R.deref($v__m_web__File_read_base64_self), "h", $w1916), "base64", $v__m_web__File_read_base64_done);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Audio_play($v__m_web__Audio_play_self, $v__m_web__Audio_play_done) {
  if (++R.calls.depth > 10000) R.stackTrap($w1926);
  R.calls.last = $w1926;
  try {
    $f_web__web_audio_play(R.readField(R.deref($v__m_web__Audio_play_self), "h", $w1918), ($v_2_sid_338) => {
  R.enterCall($w1924);
  const $j1 = R.jenter();
  try {
      let $v_2_id_339 = $f_web__to_i32($v_2_sid_338);
      if ($f_web__web_slot_ok($v_2_id_339, $w1919)) {
          $f_web__web_slot_free($v_2_id_339, $w1920);
          ($v__m_web__Audio_play_done)(R.clone(R.variant("Result<bool>", "Ok", [true], $w1921)));
      } else {
          let $v_3_m_340 = $f_web__web_slot_err($v_2_id_339, $w1922);
          $f_web__web_slot_free($v_2_id_339, $w1923);
          ($v__m_web__Audio_play_done)(R.clone($f_web__fail_bool_("web::audio", $v_3_m_340)));
      }
  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit($j1); R.leaveCall(); }
    }, $w1925);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Audio_pause($v__m_web__Audio_pause_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1929);
  R.calls.last = $w1929;
  try {
    $f_web__web_call(R.readField(R.deref($v__m_web__Audio_pause_self), "h", $w1927), "pause", "", $w1928);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Audio_set_volume($v__m_web__Audio_set_volume_self, $v__m_web__Audio_set_volume_v) {
  if (++R.calls.depth > 10000) R.stackTrap($w1932);
  R.calls.last = $w1932;
  try {
    $f_web__web_set_prop_num(R.readField(R.deref($v__m_web__Audio_set_volume_self), "h", $w1930), "volume", $v__m_web__Audio_set_volume_v, $w1931);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Audio_set_loop($v__m_web__Audio_set_loop_self, $v__m_web__Audio_set_loop_b) {
  if (++R.calls.depth > 10000) R.stackTrap($w1935);
  R.calls.last = $w1935;
  try {
    $f_web__web_set_prop_bool(R.readField(R.deref($v__m_web__Audio_set_loop_self), "h", $w1933), "loop", $v__m_web__Audio_set_loop_b, $w1934);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Audio_set_muted($v__m_web__Audio_set_muted_self, $v__m_web__Audio_set_muted_b) {
  if (++R.calls.depth > 10000) R.stackTrap($w1938);
  R.calls.last = $w1938;
  try {
    $f_web__web_set_prop_bool(R.readField(R.deref($v__m_web__Audio_set_muted_self), "h", $w1936), "muted", $v__m_web__Audio_set_muted_b, $w1937);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Audio_seek($v__m_web__Audio_seek_self, $v__m_web__Audio_seek_seconds) {
  if (++R.calls.depth > 10000) R.stackTrap($w1941);
  R.calls.last = $w1941;
  try {
    $f_web__web_set_prop_num(R.readField(R.deref($v__m_web__Audio_seek_self), "h", $w1939), "currentTime", $v__m_web__Audio_seek_seconds, $w1940);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Audio_time($v__m_web__Audio_time_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1944);
  R.calls.last = $w1944;
  try {
    return $f_web__web_prop_num(R.readField(R.deref($v__m_web__Audio_time_self), "h", $w1942), "currentTime", $w1943);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Audio_duration($v__m_web__Audio_duration_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1947);
  R.calls.last = $w1947;
  try {
    return $f_web__web_prop_num(R.readField(R.deref($v__m_web__Audio_duration_self), "h", $w1945), "duration", $w1946);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Audio_is_paused($v__m_web__Audio_is_paused_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1950);
  R.calls.last = $w1950;
  try {
    return $f_web__web_prop_bool(R.readField(R.deref($v__m_web__Audio_is_paused_self), "h", $w1948), "paused", $w1949);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Audio_ended($v__m_web__Audio_ended_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1953);
  R.calls.last = $w1953;
  try {
    return $f_web__web_prop_bool(R.readField(R.deref($v__m_web__Audio_ended_self), "h", $w1951), "ended", $w1952);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Audio_on($v__m_web__Audio_on_self, $v__m_web__Audio_on_kind, $v__m_web__Audio_on_f) {
  if (++R.calls.depth > 10000) R.stackTrap($w1955);
  R.calls.last = $w1955;
  try {
    return $f_web__on(R.struct("web::Node", { h: R.readField(R.deref($v__m_web__Audio_on_self), "h", $w1954) }), $v__m_web__Audio_on_kind, $v__m_web__Audio_on_f);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_web__Observer_stop($v__m_web__Observer_stop_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1958);
  R.calls.last = $w1958;
  try {
    $f_web__web_observer_stop(R.readField(R.deref($v__m_web__Observer_stop_self), "id", $w1956), $w1957);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__Sink_plot($v__m_canvas__Sink_plot_self, $v__m_canvas__Sink_plot_x, $v__m_canvas__Sink_plot_y, $v__m_canvas__Sink_plot_color, $v__m_canvas__Sink_plot_cover) {
  if (++R.calls.depth > 10000) R.stackTrap($w1959);
  R.calls.last = $w1959;
  try {
    $f_canvas__s_plot($v__m_canvas__Sink_plot_self, $v__m_canvas__Sink_plot_x, $v__m_canvas__Sink_plot_y, $v__m_canvas__Sink_plot_color, $v__m_canvas__Sink_plot_cover);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__Sink_hline($v__m_canvas__Sink_hline_self, $v__m_canvas__Sink_hline_x, $v__m_canvas__Sink_hline_y, $v__m_canvas__Sink_hline_len, $v__m_canvas__Sink_hline_color) {
  if (++R.calls.depth > 10000) R.stackTrap($w1960);
  R.calls.last = $w1960;
  try {
    $f_canvas__row($v__m_canvas__Sink_hline_self, $v__m_canvas__Sink_hline_x, $v__m_canvas__Sink_hline_y, $v__m_canvas__Sink_hline_len, $v__m_canvas__Sink_hline_color, 255n);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__Sink_vline($v__m_canvas__Sink_vline_self, $v__m_canvas__Sink_vline_x, $v__m_canvas__Sink_vline_y, $v__m_canvas__Sink_vline_len, $v__m_canvas__Sink_vline_color) {
  if (++R.calls.depth > 10000) R.stackTrap($w1963);
  R.calls.last = $w1963;
  try {
    let $v__m_canvas__Sink_vline_x_n = Number($v__m_canvas__Sink_vline_x);
    let $v__m_canvas__Sink_vline_y_n = Number($v__m_canvas__Sink_vline_y);
    let $v__m_canvas__Sink_vline_len_n = Number($v__m_canvas__Sink_vline_len);
    let $v__m_canvas__Sink_vline_color_n = Number($v__m_canvas__Sink_vline_color);
    let $v_1_i_341 = 0;
    while (($v_1_i_341 < $v__m_canvas__Sink_vline_len_n)) {
      $m_canvas__Sink_plot($v__m_canvas__Sink_vline_self, BigInt($v__m_canvas__Sink_vline_x_n), BigInt(R.ckN($v__m_canvas__Sink_vline_y_n + $v_1_i_341, -2147483648, 2147483647, "int32", $w1961)), BigInt($v__m_canvas__Sink_vline_color_n), 255n);
      $v_1_i_341 = R.ckN($v_1_i_341 + 1, -2147483648, 2147483647, "int32", $w1962);
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__Sink_fill_rect($v__m_canvas__Sink_fill_rect_self, $v__m_canvas__Sink_fill_rect_x, $v__m_canvas__Sink_fill_rect_y, $v__m_canvas__Sink_fill_rect_w, $v__m_canvas__Sink_fill_rect_h, $v__m_canvas__Sink_fill_rect_color) {
  if (++R.calls.depth > 10000) R.stackTrap($w1966);
  R.calls.last = $w1966;
  try {
    let $v__m_canvas__Sink_fill_rect_x_n = Number($v__m_canvas__Sink_fill_rect_x);
    let $v__m_canvas__Sink_fill_rect_y_n = Number($v__m_canvas__Sink_fill_rect_y);
    let $v__m_canvas__Sink_fill_rect_w_n = Number($v__m_canvas__Sink_fill_rect_w);
    let $v__m_canvas__Sink_fill_rect_h_n = Number($v__m_canvas__Sink_fill_rect_h);
    let $v__m_canvas__Sink_fill_rect_color_n = Number($v__m_canvas__Sink_fill_rect_color);
    let $v_1_i_342 = 0;
    while (($v_1_i_342 < $v__m_canvas__Sink_fill_rect_h_n)) {
      $f_canvas__row($v__m_canvas__Sink_fill_rect_self, BigInt($v__m_canvas__Sink_fill_rect_x_n), BigInt(R.ckN($v__m_canvas__Sink_fill_rect_y_n + $v_1_i_342, -2147483648, 2147483647, "int32", $w1964)), BigInt($v__m_canvas__Sink_fill_rect_w_n), BigInt($v__m_canvas__Sink_fill_rect_color_n), 255n);
      $v_1_i_342 = R.ckN($v_1_i_342 + 1, -2147483648, 2147483647, "int32", $w1965);
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__Sink_span_opaque($v__m_canvas__Sink_span_opaque_self, $v__m_canvas__Sink_span_opaque_x0, $v__m_canvas__Sink_span_opaque_y, $v__m_canvas__Sink_span_opaque_x1, $v__m_canvas__Sink_span_opaque_color) {
  if (++R.calls.depth > 10000) R.stackTrap($w1968);
  R.calls.last = $w1968;
  try {
    $f_canvas__row($v__m_canvas__Sink_span_opaque_self, $v__m_canvas__Sink_span_opaque_x0, $v__m_canvas__Sink_span_opaque_y, R.subB($v__m_canvas__Sink_span_opaque_x1, $v__m_canvas__Sink_span_opaque_x0, -2147483648n, 2147483647n, "int32", $w1967), $v__m_canvas__Sink_span_opaque_color, 255n);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__Sink_blend_span($v__m_canvas__Sink_blend_span_self, $v__m_canvas__Sink_blend_span_x, $v__m_canvas__Sink_blend_span_y, $v__m_canvas__Sink_blend_span_len, $v__m_canvas__Sink_blend_span_color) {
  if (++R.calls.depth > 10000) R.stackTrap($w1969);
  R.calls.last = $w1969;
  try {
    $f_canvas__row($v__m_canvas__Sink_blend_span_self, $v__m_canvas__Sink_blend_span_x, $v__m_canvas__Sink_blend_span_y, $v__m_canvas__Sink_blend_span_len, $v__m_canvas__Sink_blend_span_color, $f_pixelsink__alpha($v__m_canvas__Sink_blend_span_color));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__Sink_width($v__m_canvas__Sink_width_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1971);
  R.calls.last = $w1971;
  try {
    return R.readField(R.deref($v__m_canvas__Sink_width_self), "w", $w1970);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__Sink_height($v__m_canvas__Sink_height_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1973);
  R.calls.last = $w1973;
  try {
    return R.readField(R.deref($v__m_canvas__Sink_height_self), "h", $w1972);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__Sink_clip_x0($v__m_canvas__Sink_clip_x0_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1975);
  R.calls.last = $w1975;
  try {
    return R.readField(R.deref($v__m_canvas__Sink_clip_x0_self), "x0", $w1974);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__Sink_clip_y0($v__m_canvas__Sink_clip_y0_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1977);
  R.calls.last = $w1977;
  try {
    return R.readField(R.deref($v__m_canvas__Sink_clip_y0_self), "y0", $w1976);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__Sink_clip_x1($v__m_canvas__Sink_clip_x1_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1979);
  R.calls.last = $w1979;
  try {
    return R.readField(R.deref($v__m_canvas__Sink_clip_x1_self), "x1", $w1978);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__Sink_clip_y1($v__m_canvas__Sink_clip_y1_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1981);
  R.calls.last = $w1981;
  try {
    return R.readField(R.deref($v__m_canvas__Sink_clip_y1_self), "y1", $w1980);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__Sink_flush($v__m_canvas__Sink_flush_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w1982);
  R.calls.last = $w1982;
  try {
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__BufferSink_plot($v__m_canvas__BufferSink_plot_self, $v__m_canvas__BufferSink_plot_x, $v__m_canvas__BufferSink_plot_y, $v__m_canvas__BufferSink_plot_color, $v__m_canvas__BufferSink_plot_cover) {
  if (++R.calls.depth > 10000) R.stackTrap($w1991);
  R.calls.last = $w1991;
  try {
    if (R.readField(R.deref($v__m_canvas__BufferSink_plot_self), "simple", $w1983)) {
        $f_canvas__s_plot(R.ref(() => R.deref($v__m_canvas__BufferSink_plot_self).f.inner, ($x) => { R.deref($v__m_canvas__BufferSink_plot_self).f.inner = $x; }), $v__m_canvas__BufferSink_plot_x, $v__m_canvas__BufferSink_plot_y, $v__m_canvas__BufferSink_plot_color, $v__m_canvas__BufferSink_plot_cover);
        return;
    }
    if (R.deepEq($v__m_canvas__BufferSink_plot_cover, 0n)) {
        return;
    }
    if ((((($v__m_canvas__BufferSink_plot_x < R.readField(R.deref($v__m_canvas__BufferSink_plot_self), "x0", $w1984)) || ($v__m_canvas__BufferSink_plot_y < R.readField(R.deref($v__m_canvas__BufferSink_plot_self), "y0", $w1985))) || ($v__m_canvas__BufferSink_plot_x >= R.readField(R.deref($v__m_canvas__BufferSink_plot_self), "x1", $w1986))) || ($v__m_canvas__BufferSink_plot_y >= R.readField(R.deref($v__m_canvas__BufferSink_plot_self), "y1", $w1987)))) {
        return;
    }
    let $v_1_a_343 = R.divN(R.ckN(R.mulN(Number($f_pixelsink__alpha($v__m_canvas__BufferSink_plot_color)), Number($v__m_canvas__BufferSink_plot_cover), 0, 4294967295, "uint32", $w1988) + 127, 0, 4294967295, "uint32", $w1989), 255, 0, 4294967295, "uint32", $w1990);
    if (($v_1_a_343 === 0)) {
        return;
    }
    $f_canvas__brow($v__m_canvas__BufferSink_plot_self, $v__m_canvas__BufferSink_plot_x, $v__m_canvas__BufferSink_plot_y, 1n, $v__m_canvas__BufferSink_plot_color, BigInt($v_1_a_343));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__BufferSink_hline($v__m_canvas__BufferSink_hline_self, $v__m_canvas__BufferSink_hline_x, $v__m_canvas__BufferSink_hline_y, $v__m_canvas__BufferSink_hline_len, $v__m_canvas__BufferSink_hline_color) {
  if (++R.calls.depth > 10000) R.stackTrap($w1993);
  R.calls.last = $w1993;
  try {
    if (R.readField(R.deref($v__m_canvas__BufferSink_hline_self), "simple", $w1992)) {
        $f_canvas__row(R.ref(() => R.deref($v__m_canvas__BufferSink_hline_self).f.inner, ($x) => { R.deref($v__m_canvas__BufferSink_hline_self).f.inner = $x; }), $v__m_canvas__BufferSink_hline_x, $v__m_canvas__BufferSink_hline_y, $v__m_canvas__BufferSink_hline_len, $v__m_canvas__BufferSink_hline_color, 255n);
        return;
    }
    $f_canvas__brow($v__m_canvas__BufferSink_hline_self, $v__m_canvas__BufferSink_hline_x, $v__m_canvas__BufferSink_hline_y, $v__m_canvas__BufferSink_hline_len, $v__m_canvas__BufferSink_hline_color, 255n);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__BufferSink_vline($v__m_canvas__BufferSink_vline_self, $v__m_canvas__BufferSink_vline_x, $v__m_canvas__BufferSink_vline_y, $v__m_canvas__BufferSink_vline_len, $v__m_canvas__BufferSink_vline_color) {
  if (++R.calls.depth > 10000) R.stackTrap($w1996);
  R.calls.last = $w1996;
  try {
    let $v__m_canvas__BufferSink_vline_x_n = Number($v__m_canvas__BufferSink_vline_x);
    let $v__m_canvas__BufferSink_vline_y_n = Number($v__m_canvas__BufferSink_vline_y);
    let $v__m_canvas__BufferSink_vline_len_n = Number($v__m_canvas__BufferSink_vline_len);
    let $v__m_canvas__BufferSink_vline_color_n = Number($v__m_canvas__BufferSink_vline_color);
    let $v_1_i_344 = 0;
    while (($v_1_i_344 < $v__m_canvas__BufferSink_vline_len_n)) {
      $m_canvas__BufferSink_plot($v__m_canvas__BufferSink_vline_self, BigInt($v__m_canvas__BufferSink_vline_x_n), BigInt(R.ckN($v__m_canvas__BufferSink_vline_y_n + $v_1_i_344, -2147483648, 2147483647, "int32", $w1994)), BigInt($v__m_canvas__BufferSink_vline_color_n), 255n);
      $v_1_i_344 = R.ckN($v_1_i_344 + 1, -2147483648, 2147483647, "int32", $w1995);
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__BufferSink_fill_rect($v__m_canvas__BufferSink_fill_rect_self, $v__m_canvas__BufferSink_fill_rect_x, $v__m_canvas__BufferSink_fill_rect_y, $v__m_canvas__BufferSink_fill_rect_w, $v__m_canvas__BufferSink_fill_rect_h, $v__m_canvas__BufferSink_fill_rect_color) {
  if (++R.calls.depth > 10000) R.stackTrap($w2001);
  R.calls.last = $w2001;
  try {
    let $v__m_canvas__BufferSink_fill_rect_x_n = Number($v__m_canvas__BufferSink_fill_rect_x);
    let $v__m_canvas__BufferSink_fill_rect_y_n = Number($v__m_canvas__BufferSink_fill_rect_y);
    let $v__m_canvas__BufferSink_fill_rect_w_n = Number($v__m_canvas__BufferSink_fill_rect_w);
    let $v__m_canvas__BufferSink_fill_rect_h_n = Number($v__m_canvas__BufferSink_fill_rect_h);
    let $v__m_canvas__BufferSink_fill_rect_color_n = Number($v__m_canvas__BufferSink_fill_rect_color);
    let $v_1_i_345 = 0;
    while (($v_1_i_345 < $v__m_canvas__BufferSink_fill_rect_h_n)) {
      if (R.readField(R.deref($v__m_canvas__BufferSink_fill_rect_self), "simple", $w1997)) {
          $f_canvas__row(R.ref(() => R.deref($v__m_canvas__BufferSink_fill_rect_self).f.inner, ($x) => { R.deref($v__m_canvas__BufferSink_fill_rect_self).f.inner = $x; }), BigInt($v__m_canvas__BufferSink_fill_rect_x_n), BigInt(R.ckN($v__m_canvas__BufferSink_fill_rect_y_n + $v_1_i_345, -2147483648, 2147483647, "int32", $w1998)), BigInt($v__m_canvas__BufferSink_fill_rect_w_n), BigInt($v__m_canvas__BufferSink_fill_rect_color_n), 255n);
      } else {
          $f_canvas__brow($v__m_canvas__BufferSink_fill_rect_self, BigInt($v__m_canvas__BufferSink_fill_rect_x_n), BigInt(R.ckN($v__m_canvas__BufferSink_fill_rect_y_n + $v_1_i_345, -2147483648, 2147483647, "int32", $w1999)), BigInt($v__m_canvas__BufferSink_fill_rect_w_n), BigInt($v__m_canvas__BufferSink_fill_rect_color_n), 255n);
      }
      $v_1_i_345 = R.ckN($v_1_i_345 + 1, -2147483648, 2147483647, "int32", $w2000);
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__BufferSink_span_opaque($v__m_canvas__BufferSink_span_opaque_self, $v__m_canvas__BufferSink_span_opaque_x0, $v__m_canvas__BufferSink_span_opaque_y, $v__m_canvas__BufferSink_span_opaque_x1, $v__m_canvas__BufferSink_span_opaque_color) {
  if (++R.calls.depth > 10000) R.stackTrap($w2005);
  R.calls.last = $w2005;
  try {
    if (R.readField(R.deref($v__m_canvas__BufferSink_span_opaque_self), "simple", $w2002)) {
        $f_canvas__row(R.ref(() => R.deref($v__m_canvas__BufferSink_span_opaque_self).f.inner, ($x) => { R.deref($v__m_canvas__BufferSink_span_opaque_self).f.inner = $x; }), $v__m_canvas__BufferSink_span_opaque_x0, $v__m_canvas__BufferSink_span_opaque_y, R.subB($v__m_canvas__BufferSink_span_opaque_x1, $v__m_canvas__BufferSink_span_opaque_x0, -2147483648n, 2147483647n, "int32", $w2003), $v__m_canvas__BufferSink_span_opaque_color, 255n);
        return;
    }
    $f_canvas__brow($v__m_canvas__BufferSink_span_opaque_self, $v__m_canvas__BufferSink_span_opaque_x0, $v__m_canvas__BufferSink_span_opaque_y, R.subB($v__m_canvas__BufferSink_span_opaque_x1, $v__m_canvas__BufferSink_span_opaque_x0, -2147483648n, 2147483647n, "int32", $w2004), $v__m_canvas__BufferSink_span_opaque_color, 255n);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__BufferSink_blend_span($v__m_canvas__BufferSink_blend_span_self, $v__m_canvas__BufferSink_blend_span_x, $v__m_canvas__BufferSink_blend_span_y, $v__m_canvas__BufferSink_blend_span_len, $v__m_canvas__BufferSink_blend_span_color) {
  if (++R.calls.depth > 10000) R.stackTrap($w2007);
  R.calls.last = $w2007;
  try {
    if (R.readField(R.deref($v__m_canvas__BufferSink_blend_span_self), "simple", $w2006)) {
        $f_canvas__row(R.ref(() => R.deref($v__m_canvas__BufferSink_blend_span_self).f.inner, ($x) => { R.deref($v__m_canvas__BufferSink_blend_span_self).f.inner = $x; }), $v__m_canvas__BufferSink_blend_span_x, $v__m_canvas__BufferSink_blend_span_y, $v__m_canvas__BufferSink_blend_span_len, $v__m_canvas__BufferSink_blend_span_color, $f_pixelsink__alpha($v__m_canvas__BufferSink_blend_span_color));
        return;
    }
    $f_canvas__brow($v__m_canvas__BufferSink_blend_span_self, $v__m_canvas__BufferSink_blend_span_x, $v__m_canvas__BufferSink_blend_span_y, $v__m_canvas__BufferSink_blend_span_len, $v__m_canvas__BufferSink_blend_span_color, $f_pixelsink__alpha($v__m_canvas__BufferSink_blend_span_color));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__BufferSink_width($v__m_canvas__BufferSink_width_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w2009);
  R.calls.last = $w2009;
  try {
    return R.readField(R.deref($v__m_canvas__BufferSink_width_self), "w", $w2008);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__BufferSink_height($v__m_canvas__BufferSink_height_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w2011);
  R.calls.last = $w2011;
  try {
    return R.readField(R.deref($v__m_canvas__BufferSink_height_self), "h", $w2010);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__BufferSink_clip_x0($v__m_canvas__BufferSink_clip_x0_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w2013);
  R.calls.last = $w2013;
  try {
    return R.readField(R.deref($v__m_canvas__BufferSink_clip_x0_self), "x0", $w2012);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__BufferSink_clip_y0($v__m_canvas__BufferSink_clip_y0_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w2015);
  R.calls.last = $w2015;
  try {
    return R.readField(R.deref($v__m_canvas__BufferSink_clip_y0_self), "y0", $w2014);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__BufferSink_clip_x1($v__m_canvas__BufferSink_clip_x1_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w2017);
  R.calls.last = $w2017;
  try {
    return R.readField(R.deref($v__m_canvas__BufferSink_clip_x1_self), "x1", $w2016);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__BufferSink_clip_y1($v__m_canvas__BufferSink_clip_y1_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w2019);
  R.calls.last = $w2019;
  try {
    return R.readField(R.deref($v__m_canvas__BufferSink_clip_y1_self), "y1", $w2018);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $m_canvas__BufferSink_flush($v__m_canvas__BufferSink_flush_self) {
  if (++R.calls.depth > 10000) R.stackTrap($w2044);
  R.calls.last = $w2044;
  try {
    if (R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "simple", $w2020)) {
        return;
    }
    if (((R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "dx1", $w2021) <= R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "dx0", $w2022)) || (R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "dy1", $w2023) <= R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "dy0", $w2024)))) {
        return;
    }
    let $v_1_x1_346 = Number(R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "dx1", $w2025));
    let $v_1_y1_347 = Number(R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "dy1", $w2026));
    if (($v_1_x1_346 > Number(R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "w", $w2027)))) {
        $v_1_x1_346 = Number(R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "w", $w2028));
    }
    if (($v_1_y1_347 > Number(R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "h", $w2029)))) {
        $v_1_y1_347 = Number(R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "h", $w2030));
    }
    let $v_1_dxa_348 = Number($f_canvas__dlo(R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "dx0", $w2031), R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "r", $w2032)));
    let $v_1_dya_349 = Number($f_canvas__dlo(R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "dy0", $w2033), R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "r", $w2034)));
    let $v_1_dxb_350 = Number($f_canvas__dhi(BigInt($v_1_x1_346), R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "r", $w2035)));
    let $v_1_dyb_351 = Number($f_canvas__dhi(BigInt($v_1_y1_347), R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "r", $w2036)));
    $f_canvas__c2d_put_image_data_dirty(R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "c", $w2037), R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "buf", $w2038), 0n, 0n, BigInt($v_1_dxa_348), BigInt($v_1_dya_349), BigInt(R.ckN($v_1_dxb_350 - $v_1_dxa_348, -2147483648, 2147483647, "int32", $w2039)), BigInt(R.ckN($v_1_dyb_351 - $v_1_dya_349, -2147483648, 2147483647, "int32", $w2040)), $w2041);
    R.deref($v__m_canvas__BufferSink_flush_self).f.dx0 = R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "w", $w2042);
    R.deref($v__m_canvas__BufferSink_flush_self).f.dy0 = R.readField(R.deref($v__m_canvas__BufferSink_flush_self), "h", $w2043);
    R.deref($v__m_canvas__BufferSink_flush_self).f.dx1 = 0n;
    R.deref($v__m_canvas__BufferSink_flush_self).f.dy1 = 0n;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.calls.depth--;
  }
}
function $initGlobals(){
$g_canvas__simple_sink_seen=R.clone(0n);$g_canvas__simple_sink_seen_ready=true;
$g_canvas__SINK_C=R.clone(R.vec_new());$g_canvas__SINK_C_ready=true;
$g_canvas__SINK_BUF=R.clone(R.vec_new());$g_canvas__SINK_BUF_ready=true;
$g_canvas__SINK_W=R.clone(R.vec_new());$g_canvas__SINK_W_ready=true;
$g_canvas__SINK_H=R.clone(R.vec_new());$g_canvas__SINK_H_ready=true;
$g_canvas__SINK_R=R.clone(R.vec_new());$g_canvas__SINK_R_ready=true;
$g_canvas__sink_allocs_seen=R.clone(0n);$g_canvas__sink_allocs_seen_ready=true;
$g_W=R.clone(360);$g_W_ready=true;
$g_H=R.clone(800);$g_H_ready=true;
$g_BAR_Y=R.clone(697);$g_BAR_Y_ready=true;
$g_FIELD_Y=R.clone(712);$g_FIELD_Y_ready=true;
$g_g_items=R.clone(R.vec_new());$g_g_items_ready=true;
$g_g_scroll=R.clone(0);$g_g_scroll_ready=true;
$g_g_cv=R.clone(0n);$g_g_cv_ready=true;
$g_g_input=R.clone(0n);$g_g_input_ready=true;
$g_g_down=R.clone(false);$g_g_down_ready=true;
$g_g_down_y=R.clone(0);$g_g_down_y_ready=true;
$g_g_down_scroll=R.clone(0);$g_g_down_scroll_ready=true;
$g_g_moved=R.clone(false);$g_g_moved_ready=true;
$g_g_down_x=R.clone(0);$g_g_down_x_ready=true;
$g_g_open=R.clone(-1n);$g_g_open_ready=true;
$g_g_drag_row=R.clone(-1n);$g_g_drag_row_ready=true;
$g_g_dx=R.clone(0);$g_g_dx_ready=true;
}
const $vt = {
  "pixelsink::PixelSink|pixelsink::NullSink": { "plot": $m_pixelsink__NullSink_plot, "hline": $m_pixelsink__NullSink_hline, "vline": $m_pixelsink__NullSink_vline, "fill_rect": $m_pixelsink__NullSink_fill_rect, "span_opaque": $m_pixelsink__NullSink_span_opaque, "blend_span": $m_pixelsink__NullSink_blend_span, "width": $m_pixelsink__NullSink_width, "height": $m_pixelsink__NullSink_height, "clip_x0": $m_pixelsink__NullSink_clip_x0, "clip_y0": $m_pixelsink__NullSink_clip_y0, "clip_x1": $m_pixelsink__NullSink_clip_x1, "clip_y1": $m_pixelsink__NullSink_clip_y1, "flush": $m_pixelsink__NullSink_flush },
  "pixelsink::PixelSink|canvas::Sink": { "plot": $m_canvas__Sink_plot, "hline": $m_canvas__Sink_hline, "vline": $m_canvas__Sink_vline, "fill_rect": $m_canvas__Sink_fill_rect, "span_opaque": $m_canvas__Sink_span_opaque, "blend_span": $m_canvas__Sink_blend_span, "width": $m_canvas__Sink_width, "height": $m_canvas__Sink_height, "clip_x0": $m_canvas__Sink_clip_x0, "clip_y0": $m_canvas__Sink_clip_y0, "clip_x1": $m_canvas__Sink_clip_x1, "clip_y1": $m_canvas__Sink_clip_y1, "flush": $m_canvas__Sink_flush },
  "pixelsink::PixelSink|canvas::BufferSink": { "plot": $m_canvas__BufferSink_plot, "hline": $m_canvas__BufferSink_hline, "vline": $m_canvas__BufferSink_vline, "fill_rect": $m_canvas__BufferSink_fill_rect, "span_opaque": $m_canvas__BufferSink_span_opaque, "blend_span": $m_canvas__BufferSink_blend_span, "width": $m_canvas__BufferSink_width, "height": $m_canvas__BufferSink_height, "clip_x0": $m_canvas__BufferSink_clip_x0, "clip_y0": $m_canvas__BufferSink_clip_y0, "clip_x1": $m_canvas__BufferSink_clip_x1, "clip_y1": $m_canvas__BufferSink_clip_y1, "flush": $m_canvas__BufferSink_flush }
};
await R.runEntry($f_main,import.meta.url,false,$initGlobals);
