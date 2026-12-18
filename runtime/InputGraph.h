#pragma once
// Value-only geometry shared across the CLR boundary. No widget references.
struct NavBox {
    int x,y,w,h,axis,group,row;
    int cx()const{return x+w/2;}
    int cy()const{return y+h/2;}
};
struct NavPanel {
    int count,focus;
    NavBox boxes[512];
};
