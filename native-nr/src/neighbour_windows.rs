#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Window {pub start:usize,pub end:usize,pub filter_start:usize,pub filter_end:usize,pub sample_start:usize,pub sample_end:usize}
pub fn windows(height:usize,rows:usize,kernel_height:usize)->Result<Vec<Window>, &'static str>{
    if height==0||height>u32::MAX as usize||!(1..=256).contains(&rows)||![3,5].contains(&kernel_height){return Err("Invalid selected neighbour geometry")}
    let mut result=Vec::new();
    for start in (0..height).step_by(rows){
        let end=start.saturating_add(rows).min(height);let filter_start=start.saturating_sub(3);let filter_end=end.saturating_add(3).min(height);
        let sample_start=filter_start.saturating_sub(9+kernel_height/2);let sample_end=filter_end.saturating_add(9+kernel_height/2).min(height);
        result.push(Window{start,end,filter_start,filter_end,sample_start,sample_end});
    }
    Ok(result)
}

// Broadcast shape1 x (2*kh*kw) x sample_height x1. X has no origin shift.
pub fn offset_bases(window:Window,kh:usize,kw:usize)->Vec<f32>{
    let height=window.sample_end-window.sample_start;
    let mut values=Vec::with_capacity(2*kh*kw*height);
    for channel in 0..2*kh*kw {for row in window.sample_start..window.sample_end {
        values.push(if channel%2==0 {(row as i64+(channel/2/kw) as i64-(kh/2) as i64) as f32}else{0.0});
    }}
    values
}
