mod hotpixel;
use hotpixel::{Filter,Parameters};
struct State { filter: Filter, stage:u32, cursor:usize }
#[unsafe(no_mangle)]
pub extern "C" fn hp_new(h:u32,w:u32,n:u32,a:f64,b:f64,strength:f64,g0:f64,g1:f64,g2:f64,g3:f64)->usize {
 if h>548||w>548{return 0}
 let p=Parameters{h:h as usize,w:w as usize,radius:n as usize,a,b,strength,gains:[g0 as f32,g1 as f32,g2 as f32,g3 as f32]};
 match Filter::new(vec![0.;8*p.h*p.w],p){Ok(filter)=>Box::into_raw(Box::new(State{filter,stage:0,cursor:0}))as usize,Err(_)=>0}
}
#[unsafe(no_mangle)] pub unsafe extern "C" fn hp_input(ptr:usize)->usize {unsafe{(&mut*(ptr as *mut State)).filter.input.as_mut_ptr()as usize}}
#[unsafe(no_mangle)] pub unsafe extern "C" fn hp_output(ptr:usize)->usize {unsafe{(&*(ptr as *mut State)).filter.output.as_ptr()as usize}}
#[unsafe(no_mangle)] pub unsafe extern "C" fn hp_mask(ptr:usize)->usize {unsafe{(&*(ptr as *mut State)).filter.mask.as_ptr()as usize}}
#[unsafe(no_mangle)] pub unsafe extern "C" fn hp_candidate(ptr:usize)->usize {unsafe{(&*(ptr as *mut State)).filter.candidate.as_ptr()as usize}}
#[unsafe(no_mangle)] pub unsafe extern "C" fn hp_changed(ptr:usize)->usize {unsafe{(&*(ptr as *mut State)).filter.changed}}
#[unsafe(no_mangle)] pub unsafe extern "C" fn hp_step(ptr:usize,limit:u32)->i32 {
 let s=unsafe{&mut*(ptr as *mut State)};if s.stage==3{return 3}if limit==0{return -1}
 if s.stage==0&&s.cursor==0 {if s.filter.input.iter().any(|v|!v.is_finite()){return -1}s.filter.output.copy_from_slice(&s.filter.input);}
 let end=(s.cursor+limit as usize).min(4*s.filter.p.h*s.filter.p.w);s.filter.stage(s.stage,s.cursor,end);s.cursor=end;
 if end==4*s.filter.p.h*s.filter.p.w{s.stage+=1;s.cursor=0;}s.stage as i32
}
#[unsafe(no_mangle)] pub unsafe extern "C" fn hp_free(ptr:usize){if ptr!=0{drop(unsafe{Box::from_raw(ptr as *mut State)});}}
